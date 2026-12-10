package com.artwithgab.awg_tracking.service;

import com.artwithgab.awg_tracking.dto.order.OrderDto;
import com.artwithgab.awg_tracking.dto.pay.PayStartResponse;
import com.artwithgab.awg_tracking.dto.pay.PayViewDto;
import com.artwithgab.awg_tracking.enums.DeliveryKind;
import com.artwithgab.awg_tracking.enums.ItemKind;
import com.artwithgab.awg_tracking.enums.OnlinePaymentMode;
import com.artwithgab.awg_tracking.enums.OnlinePaymentStatus;
import com.artwithgab.awg_tracking.enums.OrderSource;
import com.artwithgab.awg_tracking.enums.PaymentMethod;
import com.artwithgab.awg_tracking.enums.PaymentState;
import com.artwithgab.awg_tracking.exception.ApiException;
import com.artwithgab.awg_tracking.exception.BadRequestException;
import com.artwithgab.awg_tracking.exception.ConflictException;
import com.artwithgab.awg_tracking.exception.ResourceNotFoundException;
import com.artwithgab.awg_tracking.model.Customer;
import com.artwithgab.awg_tracking.model.OnlinePayment;
import com.artwithgab.awg_tracking.model.Order;
import com.artwithgab.awg_tracking.model.OrderItem;
import com.artwithgab.awg_tracking.payment.StripeClient;
import com.artwithgab.awg_tracking.repository.OnlinePaymentRepository;
import com.artwithgab.awg_tracking.repository.OrderRepository;
import jakarta.persistence.EntityManager;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.JsonNode;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

/**
 * Send link (owner, 2026-12-10): a customer who orders by WhatsApp pays a stall sale online.
 * Staff asks for the full balance or a deposit; the customer's link (the QR form or the pay page) opens a
 * Stripe Checkout Session for exactly that amount; the webhook records it. Until then the order is held:
 * no painting, no handover without collecting the payment.
 *
 * <p>Unlike a web shop checkout, nothing here ever deletes or releases the order: an expired session only
 * closes that session, and an unpaid order waits for staff (it shows in "Needs attention" after 48 h).
 */
@Service
@RequiredArgsConstructor
@Slf4j
public class OnlinePaymentService {
    /** A Checkout Session lives one hour (Stripe allows 30 min to 24 h); the customer's link opens a new one. */
    static final Duration SESSION_LIFETIME = Duration.ofHours(1);
    /** An open session closer than this to its end is replaced instead of handed out again. */
    private static final Duration REUSE_MARGIN = Duration.ofMinutes(10);

    private final OrderRepository orderRepository;
    private final OnlinePaymentRepository payments;
    private final StripeClient stripe;
    private final CalendarService calendarService;
    private final FormLinkPolicy formLinks;
    private final ViewMapper mapper;
    private final ApplicationEventPublisher events;
    private final EntityManager entityManager;
    private final Clock clock;

    // ─── Staff ──────────────────────────────────────────────────────────────

    /** Asks for (or changes) the online payment of a stall sale. A changed amount closes any open Stripe page. */
    @Transactional
    public OrderDto request(UUID orderId, OnlinePaymentMode mode, BigDecimal deposit) {
        calendarService.lockSchedule();
        Order order = orderRepository.findForHandover(orderId).orElseThrow(() -> new ResourceNotFoundException("Order not found"));
        if (order.isCancelled()) throw new ConflictException("This order was cancelled.").code("ORDER_CANCELLED");
        if (order.getSource() == OrderSource.WEB) {
            throw new ConflictException("Web shop orders are paid in the shop.").code("WEB_ORDER");
        }
        if (order.isHandedOver()) throw new ConflictException("This order is already handed over.").code("ALREADY_HANDED_OVER");
        if (order.getPaymentState() == PaymentState.PAID || order.getTotal().signum() <= 0) {
            throw new ConflictException("This order is already paid.").code("ALREADY_PAID");
        }
        if (!stripe.isConfigured()) throw unavailable();
        BigDecimal amount = null;
        if (mode == OnlinePaymentMode.DEPOSIT) {
            if (!order.postItems().isEmpty()) {
                throw new BadRequestException("Orders sent by Post are paid in full.").code("ONLINE_DEPOSIT_POST").field("mode");
            }
            if (order.getPaymentState() != PaymentState.UNPAID) {
                throw new BadRequestException("A deposit is already recorded: ask for the rest with Full.").code("ONLINE_DEPOSIT_PAID").field("mode");
            }
            amount = deposit == null ? order.getTotal().divide(BigDecimal.TWO, 2, RoundingMode.HALF_UP)
                    : deposit.setScale(2, RoundingMode.HALF_UP);
            if (amount.signum() <= 0 || amount.compareTo(order.getTotal()) >= 0) {
                throw new BadRequestException("A deposit must be more than 0 and less than the total.").code("VALIDATION").field("deposit");
            }
        }
        boolean first = order.getOnlinePaymentMode() == null;
        boolean changed = first || order.getOnlinePaymentMode() != mode
                || (amount != null && (order.getOnlinePaymentDeposit() == null || order.getOnlinePaymentDeposit().compareTo(amount) != 0));
        if (first) order.setOnlinePaymentAfterConfirmation(order.isFormSubmitted());
        order.setOnlinePaymentMode(mode);
        order.setOnlinePaymentDeposit(amount);
        if (changed) {
            order.setOnlinePaymentRequestedAt(clock.instant());
            if (!first) closeOpenSessions(order);
        }
        return mapper.order(order);
    }

    /** Staff stops asking for the online payment (the customer pays at the stall instead): the hold ends. */
    @Transactional
    public OrderDto stop(UUID orderId) {
        calendarService.lockSchedule();
        Order order = orderRepository.findForHandover(orderId).orElseThrow(() -> new ResourceNotFoundException("Order not found"));
        if (clearRequest(order)) events.publishEvent(OrderNotification.from(order, OrderNotification.Kind.ORDER_CONFIRMED));
        return mapper.order(order);
    }

    /**
     * Ends the request without an online payment (staff recorded a payment, stopped it, or cancelled the order) and
     * closes open Stripe pages. Returns true when the customer completed the form while the payment was pending and so
     * never received the order confirmation: the caller sends it with its own event. Runs in the caller's transaction.
     */
    public boolean clearRequest(Order order) {
        if (order.getOnlinePaymentMode() == null) return false;
        boolean owed = order.isFormSubmitted() && !order.isOnlinePaymentAfterConfirmation() && !order.isCancelled();
        order.setOnlinePaymentMode(null);
        order.setOnlinePaymentDeposit(null);
        order.setOnlinePaymentRequestedAt(null);
        closeOpenSessions(order);
        return owed;
    }

    /** Closes the order's open Stripe pages (price changed, request changed or ended). Best effort; the job retries. */
    public void closeOpenSessions(Order order) {
        for (OnlinePayment p : payments.findByOrderIdAndStatus(order.getId(), OnlinePaymentStatus.OPEN)) {
            try {
                close(p);
            } catch (RuntimeException e) {
                log.warn("Could not close Send link session of order {}; the reconcile job retries", order.getCode());
            }
        }
    }

    // ─── Customer (public, behind the form token) ───────────────────────────

    @Transactional(readOnly = true)
    public PayViewDto view(String token) {
        Order order = find(token);
        return payView(order);
    }

    /**
     * Opens (or hands out again) the Stripe page for what the customer owes now. The amount always comes from the
     * order, never from the request.
     */
    @Transactional
    public PayStartResponse start(String token, String locale) {
        Order order = find(token);
        if (!stripe.isConfigured()) throw unavailable();
        // Authorise by token first, then serialise with the webhook, the job and staff changes.
        calendarService.lockSchedule();
        entityManager.refresh(order);
        if (order.isCancelled()) throw new ResourceNotFoundException("This order was cancelled.").code("FORM_CANCELLED");
        if (order.isUnconfirmedWeb()) throw new ConflictException("This order is waiting for its online payment.").code("PAYMENT_PENDING");
        if (!order.isAwaitingOnlinePayment()) {
            throw order.getPaymentState() == PaymentState.PAID
                    ? new ConflictException("This order is already paid.").code("ONLINE_PAYMENT_DONE")
                    : new ConflictException("No online payment is open for this order.").code("ONLINE_PAYMENT_NOT_REQUESTED");
        }
        BigDecimal due = order.onlineAmountDue();
        if (due.signum() <= 0) throw new ConflictException("The amount to pay changed. Please contact us.").code("ONLINE_PAYMENT_CHANGED");
        if (locale != null) order.setLocale(locale);
        Instant now = clock.instant();
        List<OnlinePayment> open = payments.findByOrderIdAndStatus(order.getId(), OnlinePaymentStatus.OPEN);
        // A second tap or tab gets the same page, so the customer cannot pay twice by accident.
        for (OnlinePayment p : open) {
            if (p.getAmount().compareTo(due) == 0 && p.getExpiresAt().isAfter(now.plus(REUSE_MARGIN))) {
                return new PayStartResponse(p.getCheckoutUrl());
            }
        }
        for (OnlinePayment p : open) close(p);
        if (!order.isAwaitingOnlinePayment()) throw new ConflictException("This order is already paid.").code("ONLINE_PAYMENT_DONE");
        if (order.onlineAmountDue().compareTo(due) != 0) {
            throw new ConflictException("The amount to pay changed. Please contact us.").code("ONLINE_PAYMENT_CHANGED");
        }
        UUID id = UUID.randomUUID();
        Instant expires = now.plus(SESSION_LIFETIME);
        Customer customer = order.getCustomer();
        String email = customer == null || customer.getEmail() == null || customer.getEmail().isBlank() ? null : customer.getEmail().trim();
        StripeClient.Session session = stripe.createPaymentSession(id.toString(), order.getId().toString(), order.getCode(), email,
                lineName(order), due, expires, order.getLocale());
        if (session.id() == null || !session.id().startsWith("cs_") || session.url() == null || session.url().isBlank()) {
            log.warn("Stripe returned an unusable payment session for order {}", order.getCode());
            throw new StripeClient.PaymentProviderException();
        }
        OnlinePayment p = new OnlinePayment();
        p.setId(id);
        p.setOrder(order);
        p.setStripeSessionId(session.id());
        p.setCheckoutUrl(session.url());
        p.setAmount(due);
        p.setStatus(OnlinePaymentStatus.OPEN);
        p.setCreatedAt(now);
        p.setExpiresAt(expires);
        payments.save(p);
        return new PayStartResponse(session.url());
    }

    // ─── Stripe ─────────────────────────────────────────────────────────────

    /**
     * Handles a verified Stripe event when it belongs to a Send link session; returns false to let the web shop
     * handle it. Idempotent: a replayed event changes nothing.
     */
    @Transactional
    public boolean handleEvent(JsonNode event) {
        JsonNode session = event.path("data").path("object");
        String sessionId = session.path("id").asString("");
        if (sessionId.isEmpty()) return false;
        boolean ours = StripeClient.SEND_LINK_PURPOSE.equals(session.path("metadata").path("purpose").asString(""));
        if (!ours && payments.findByStripeSessionId(sessionId).isEmpty()) return false;
        calendarService.lockSchedule();
        Optional<OnlinePayment> found = payments.findByStripeSessionId(sessionId);
        if (found.isEmpty()) {
            if ("paid".equals(session.path("payment_status").asString(""))) {
                log.error("PAID Send link session {} has no record; check it in Stripe", sessionId);
            } else {
                log.warn("Stripe event for unknown Send link session {}", sessionId);
            }
            return true;
        }
        OnlinePayment p = found.get();
        switch (event.path("type").asString("")) {
            case "checkout.session.completed", "checkout.session.async_payment_succeeded" -> settle(p, session);
            case "checkout.session.expired", "checkout.session.async_payment_failed" -> {
                if (p.getStatus() == OnlinePaymentStatus.OPEN) p.setStatus(OnlinePaymentStatus.EXPIRED);
            }
            default -> {
                // Other events are not used.
            }
        }
        return true;
    }

    /** Sessions past their hour that no webhook closed: ask Stripe what happened (paid → recorded, else expired). */
    @Scheduled(fixedDelayString = "PT5M", initialDelayString = "PT1M")
    @Transactional
    public void reconcile() {
        Instant cutoff = clock.instant().minus(Duration.ofMinutes(2));
        if (payments.findByStatusAndExpiresAtBefore(OnlinePaymentStatus.OPEN, cutoff).isEmpty()) return;
        calendarService.lockSchedule();
        for (OnlinePayment p : payments.findByStatusAndExpiresAtBefore(OnlinePaymentStatus.OPEN, cutoff)) {
            try {
                close(p);
            } catch (RuntimeException e) {
                log.warn("Could not reconcile Send link session of order {}; will retry", p.getOrder().getCode());
            }
        }
    }

    /** Expires an open session; if Stripe says it was paid meanwhile, the payment is recorded instead. */
    private void close(OnlinePayment p) {
        if (p.getStatus() != OnlinePaymentStatus.OPEN) return;
        String status = stripe.expireOrReconcile(p.getStripeSessionId());
        if ("complete".equals(status)) settle(p, stripe.retrieveSession(p.getStripeSessionId()));
        else p.setStatus(OnlinePaymentStatus.EXPIRED);
    }

    /**
     * Records a paid session. Anything unexpected (amount, currency, a cancelled order, a request that changed or
     * was already settled, i.e. paid twice) is kept for staff to check in Stripe instead of being recorded.
     */
    private void settle(OnlinePayment p, JsonNode session) {
        if (session == null || !"paid".equals(session.path("payment_status").asString(""))) return;
        if (p.getStatus() == OnlinePaymentStatus.PAID || p.getStatus() == OnlinePaymentStatus.REVIEW) return;
        Order order = p.getOrder();
        Instant now = clock.instant();
        p.setPaidAt(now);
        long expectedCents = p.getAmount().movePointRight(2).longValueExact();
        boolean amountOk = session.path("amount_total").asLong(-1) == expectedCents
                && "eur".equalsIgnoreCase(session.path("currency").asString(""));
        boolean stillOwed = order.isAwaitingOnlinePayment() && p.getAmount().compareTo(order.onlineAmountDue()) == 0;
        if (!amountOk || !stillOwed) {
            p.setStatus(OnlinePaymentStatus.REVIEW);
            order.setOnlinePaymentReview(true);
            log.error("Send link payment of order {} needs review: amountOk={} stillOwed={} cancelled={}",
                    order.getCode(), amountOk, stillOwed, order.isCancelled());
            events.publishEvent(OrderNotification.from(order, OrderNotification.Kind.ONLINE_PAYMENT_REVIEW));
            return;
        }
        p.setStatus(OnlinePaymentStatus.PAID);
        BigDecimal received = (order.getAmountPaid() == null ? BigDecimal.ZERO : order.getAmountPaid()).add(p.getAmount());
        if (received.compareTo(order.getTotal()) >= 0) {
            order.setPaymentState(PaymentState.PAID);
            order.setAmountPaid(order.getTotal());
        } else {
            order.setPaymentState(PaymentState.DEPOSIT);
            order.setAmountPaid(received);
        }
        order.setPaymentMethod(PaymentMethod.CARD);
        order.setOnlinePaymentMode(null);
        order.setOnlinePaymentDeposit(null);
        order.setOnlinePaymentRequestedAt(null);
        // A pay-only link: staff had filled in everything, so the payment completes the order.
        if (!order.isFormSubmitted() && formComplete(order)) order.setFormSubmitted(true);
        // The e-mail reads onlinePaymentAfterConfirmation after commit, so it is left as it was.
        for (OnlinePayment other : payments.findByOrderIdAndStatus(order.getId(), OnlinePaymentStatus.OPEN)) {
            if (other == p) continue;
            try {
                close(other);
            } catch (RuntimeException e) {
                log.warn("Could not close another Send link session of order {}; the reconcile job retries", order.getCode());
            }
        }
        events.publishEvent(OrderNotification.from(order, OrderNotification.Kind.ONLINE_PAID));
        log.info("Send link payment of order {} recorded ({} EUR)", order.getCode(), p.getAmount());
    }

    // ─── Helpers ────────────────────────────────────────────────────────────

    /** Same lookup and errors as the QR form, so a dead link reads the same everywhere. */
    private Order find(String token) {
        if (token == null || token.length() < 20 || token.length() > 100) throw new ResourceNotFoundException("This link is not valid.");
        Order order = orderRepository.findByFormToken(token).orElseThrow(() -> new ResourceNotFoundException("This link is not valid."));
        if (order.isCancelled()) throw new ResourceNotFoundException("This order was cancelled.").code("FORM_CANCELLED");
        if (formLinks.isExpired(order)) throw new ResourceNotFoundException("This link has expired.").code("FORM_EXPIRED");
        return order;
    }

    private PayViewDto payView(Order order) {
        BigDecimal paid = order.getAmountPaid() == null ? BigDecimal.ZERO : order.getAmountPaid();
        BigDecimal due = order.onlineAmountDue();
        String state;
        if (order.isAwaitingOnlinePayment()) state = due.signum() > 0 ? "due" : "changed";
        else state = order.getOnlinePaymentMode() == null && order.getPaymentState() != PaymentState.PAID ? "none" : "settled";
        if (order.getPaymentState() == PaymentState.PAID) state = "settled";
        BigDecimal balanceAfter = order.balanceDue().subtract(due).max(BigDecimal.ZERO);
        return new PayViewDto(order.getCode(), state, order.getOnlinePaymentMode(), due, order.getTotal(), paid, balanceAfter,
                stripe.isConfigured());
    }

    /** True when the QR form has everything the customer submit requires, so the order can start without it. */
    static boolean formComplete(Order order) {
        Customer c = order.getCustomer();
        if (c == null || c.publicName().isEmpty() || blank(c.getPhone()) || blank(c.getEmail())) return false;
        boolean needsAddress = order.getOrderItems().stream().anyMatch(i -> i.getDeliveryKind() != DeliveryKind.MARKET);
        if (needsAddress && order.getDeliveryAddress() == null) return false;
        for (OrderItem item : order.getOrderItems()) {
            if (item.getItemKind() != ItemKind.CUSTOM) continue;
            if (item.getPhotos().isEmpty()) return false;
            if (item.isWithName() && blank(item.getNameInOrnament())) return false;
        }
        return true;
    }

    private static String lineName(Order order) {
        boolean en = "en".equals(order.getLocale());
        boolean deposit = order.getOnlinePaymentMode() == OnlinePaymentMode.DEPOSIT;
        return (en ? "ArtWithGab order " : "ArtWithGab Bestellung ") + order.getCode()
                + (deposit ? (en ? " · deposit" : " · Anzahlung") : "");
    }

    private static ApiException unavailable() {
        return new StripeClient.ShopUnavailableException().code("ONLINE_PAYMENT_UNAVAILABLE");
    }

    private static boolean blank(String value) {
        return value == null || value.isBlank();
    }
}
