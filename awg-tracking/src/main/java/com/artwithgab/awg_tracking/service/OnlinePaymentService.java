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
    /** A delayed payment still unconfirmed after this goes to staff review (Stripe's async window is shorter). */
    public static final Duration PROCESSING_LIMIT = Duration.ofDays(10);

    private final OrderRepository orderRepository;
    private final OnlinePaymentRepository payments;
    private final StripeClient stripe;
    private final CalendarService calendarService;
    private final FormLinkPolicy formLinks;
    private final ViewMapper mapper;
    private final ApplicationEventPublisher events;
    private final org.springframework.transaction.support.TransactionTemplate transactions;
    private final Clock clock;

    // ─── Staff ──────────────────────────────────────────────────────────────

    /**
     * Asks for (or changes) the online payment of a stall sale. Every check runs before Stripe is called, so a
     * refused request never closes the customer's open page; a changed amount closes it.
     */
    @Transactional
    public OrderDto request(UUID orderId, OnlinePaymentMode mode, BigDecimal deposit) {
        calendarService.lockSchedule();
        Order order = lockedOrder(orderId);
        if (order.isCancelled()) throw new ConflictException("This order was cancelled.").code("ORDER_CANCELLED");
        if (order.getSource() == OrderSource.WEB) {
            throw new ConflictException("Web shop orders are paid in the shop.").code("WEB_ORDER");
        }
        if (order.isHandedOver()) throw new ConflictException("This order is already handed over.").code("ALREADY_HANDED_OVER");
        if (order.getPaymentState() == PaymentState.PAID || order.getTotal().signum() <= 0) {
            throw new ConflictException("This order is already paid.").code("ALREADY_PAID");
        }
        if (order.isOnlinePaymentReview()) throw reviewFirst();
        if (!stripe.isConfigured()) throw unavailable();
        BigDecimal amount = null;
        if (mode == OnlinePaymentMode.DEPOSIT) {
            if (order.getPaymentState() != PaymentState.UNPAID) {
                throw new BadRequestException("A deposit is already recorded: ask for the rest with Full.").code("ONLINE_DEPOSIT_PAID").field("mode");
            }
            amount = deposit == null ? order.getTotal().divide(BigDecimal.TWO, 2, RoundingMode.HALF_UP)
                    : deposit.setScale(2, RoundingMode.HALF_UP);
            if (amount.signum() <= 0 || amount.compareTo(order.getTotal()) >= 0) {
                throw new BadRequestException("A deposit must be more than 0 and less than the total.").code("VALIDATION").field("deposit");
            }
        }
        boolean changed = order.getOnlinePaymentMode() != mode
                || (amount != null && (order.getOnlinePaymentDeposit() == null || order.getOnlinePaymentDeposit().compareTo(amount) != 0));
        if (changed) closeBeforeChange(order);
        order.setOnlinePaymentMode(mode);
        order.setOnlinePaymentDeposit(amount);
        if (changed) order.setOnlinePaymentRequestedAt(clock.instant());
        return mapper.order(order);
    }

    /** Staff stops asking for the online payment (the customer pays at the stall instead): the hold ends. */
    @Transactional
    public OrderDto stop(UUID orderId) {
        calendarService.lockSchedule();
        Order order = lockedOrder(orderId);
        if (clearRequest(order)) events.publishEvent(OrderNotification.from(order, OrderNotification.Kind.ORDER_CONFIRMED));
        return mapper.order(order);
    }

    /**
     * Ends the request without an online payment (staff recorded a payment, stopped it, or cancelled the order).
     * The open Stripe pages are closed first: if one was paid meanwhile the caller's change is refused (409
     * {@code ONLINE_PAYMENT_ARRIVED}) and the webhook records the payment against the unchanged order.
     * Call it after the caller's own checks and before its changes, holding the schedule lock.
     * Returns true when the customer has an e-mail but no order confirmation yet (it waited for the payment):
     * the caller publishes {@code ORDER_CONFIRMED}.
     */
    public boolean clearRequest(Order order) {
        if (order.getOnlinePaymentMode() == null) return false;
        closeBeforeChange(order);
        order.setOnlinePaymentMode(null);
        order.setOnlinePaymentDeposit(null);
        order.setOnlinePaymentRequestedAt(null);
        return confirmationOwed(order);
    }

    /** The customer has an e-mail and never got the order confirmation (it waited for the online payment). */
    static boolean confirmationOwed(Order order) {
        Customer c = order.getCustomer();
        return !order.isConfirmationSent() && !order.isCancelled() && c != null && !blank(c.getEmail());
    }

    /**
     * Closes the order's open Stripe pages before a change to what is owed. A page that was paid meanwhile is left
     * for the webhook (or the job) and the change is refused, so the payment is recorded against the order as it
     * was. If Stripe cannot be reached the change is refused (502), so Stripe and the database never disagree about
     * an open page. A delayed payment on its way never blocks staff (it can take days, or fail without a webhook):
     * the order shows it, and if the money arrives after staff changed what is owed it goes to review.
     */
    public void closeBeforeChange(Order order) {
        if (expireOpenSessions(order)) {
            throw new ConflictException("A card payment for this order just came in. Reload the order in a minute.")
                    .code("ONLINE_PAYMENT_ARRIVED");
        }
    }

    /**
     * Expires every open page; returns true when Stripe says one was completed instead (left open, not recorded).
     * A Stripe failure propagates: the caller's change is refused rather than leaving a page open behind it.
     */
    private boolean expireOpenSessions(Order order) {
        boolean arrived = false;
        for (OnlinePayment p : payments.findByOrderIdAndStatus(order.getId(), OnlinePaymentStatus.OPEN)) {
            if ("complete".equals(stripe.expireOrReconcile(p.getStripeSessionId()))) arrived = true;
            else p.setStatus(OnlinePaymentStatus.EXPIRED);
        }
        return arrived;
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
        // An unknown link is refused before any lock (no existence oracle); the order is read once, under the locks.
        UUID id = tokenId(token);
        if (!stripe.isConfigured()) throw unavailable();
        calendarService.lockSchedule();
        Order order = checkLink(orderRepository.findForHandover(id).orElseThrow(() -> new ResourceNotFoundException("This link is not valid.")));
        if (order.isUnconfirmedWeb()) throw new ConflictException("This order is waiting for its online payment.").code("PAYMENT_PENDING");
        if (order.getPaymentState() == PaymentState.PAID) throw alreadyPaid();
        // Review and a delayed payment outlive the request, so they are checked before it.
        if (order.isOnlinePaymentReview()) {
            throw new ConflictException("We are checking a payment for this order. Please write to us.").code("ONLINE_PAYMENT_REVIEW");
        }
        if (processingNow(order)) throw processing();
        if (!order.isAwaitingOnlinePayment()) {
            throw new ConflictException("No online payment is open for this order.").code("ONLINE_PAYMENT_NOT_REQUESTED");
        }
        BigDecimal due = order.onlineAmountDue();
        if (due.signum() <= 0) throw new ConflictException("The amount to pay changed. Please contact us.").code("ONLINE_PAYMENT_CHANGED");
        Instant now = clock.instant();
        // A second tap or tab gets the same page, so the customer cannot pay twice by accident; only a page Stripe
        // still has open is handed out again (one closed behind a rolled-back change is replaced below).
        for (OnlinePayment p : payments.findByOrderIdAndStatus(order.getId(), OnlinePaymentStatus.OPEN)) {
            if (p.getAmount().compareTo(due) == 0 && p.getExpiresAt().isAfter(now.plus(REUSE_MARGIN))) {
                JsonNode live = stripe.retrieveSession(p.getStripeSessionId());
                String status = live == null ? "" : live.path("status").asString("");
                if ("open".equals(status)) return new PayStartResponse(p.getCheckoutUrl());
                // Completed before its webhook: the webhook records it; nothing is recorded here.
                if ("complete".equals(status)) throw "paid".equals(live.path("payment_status").asString("")) ? alreadyPaid() : processing();
                break;
            }
        }
        // A page paid meanwhile is recorded by the webhook against this unchanged order; nothing is recorded here.
        if (expireOpenSessions(order)) throw alreadyPaid();
        if (locale != null) order.setLocale(locale);
        UUID paymentId = UUID.randomUUID();
        Instant expires = now.plus(SESSION_LIFETIME);
        Customer customer = order.getCustomer();
        String email = customer == null || blank(customer.getEmail()) ? null : customer.getEmail().trim();
        StripeClient.Session session = stripe.createPaymentSession(paymentId.toString(), order.getId().toString(), order.getCode(), email,
                lineName(order), due, expires, order.getLocale());
        if (session.id() == null || !session.id().startsWith("cs_") || session.url() == null || session.url().isBlank()) {
            log.warn("Stripe returned an unusable payment session for order {}", order.getCode());
            throw new StripeClient.PaymentProviderException();
        }
        OnlinePayment p = new OnlinePayment();
        p.setId(paymentId);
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
        String type = event.path("type").asString("");
        JsonNode session = event.path("data").path("object");
        boolean purpose = StripeClient.SEND_LINK_PURPOSE.equals(session.path("metadata").path("purpose").asString(""));
        // Only Checkout Session events are used; anything else of ours (payment_intent.*) is acknowledged, unlocked.
        if (!type.startsWith("checkout.session.")) return purpose;
        String sessionId = session.path("id").asString("");
        if (sessionId.isEmpty()) return purpose;
        if (!purpose && !payments.existsByStripeSessionId(sessionId)) return false;
        // Nothing is loaded before the lock, so the rows read after it are fresh (two deliveries of one event).
        calendarService.lockSchedule();
        Optional<OnlinePayment> found = payments.findByStripeSessionId(sessionId);
        if (found.isEmpty()) {
            recordUnknown(sessionId, session);
            return true;
        }
        OnlinePayment p = found.get();
        orderRepository.findForHandover(p.getOrder().getId());
        switch (type) {
            case "checkout.session.completed", "checkout.session.async_payment_succeeded" -> settle(p, session);
            case "checkout.session.expired", "checkout.session.async_payment_failed" -> {
                // A failed delayed payment frees the customer's link to pay again.
                if (p.getStatus() == OnlinePaymentStatus.OPEN || p.getStatus() == OnlinePaymentStatus.PROCESSING) {
                    p.setStatus(OnlinePaymentStatus.EXPIRED);
                }
            }
            default -> {
                // Other session events are not used.
            }
        }
        return true;
    }

    /** A paid Send link session with no row (e.g. after a database restore): the order goes to review. */
    private void recordUnknown(String sessionId, JsonNode session) {
        if (!"paid".equals(session.path("payment_status").asString(""))) {
            log.warn("Stripe event for unknown Send link session {}", sessionId);
            return;
        }
        log.error("PAID Send link session {} has no record; check it in Stripe", sessionId);
        UUID orderId;
        try {
            orderId = UUID.fromString(session.path("metadata").path("orderId").asString(""));
        } catch (IllegalArgumentException e) {
            return;
        }
        orderRepository.findForHandover(orderId).ifPresent(order -> {
            order.setOnlinePaymentReview(true);
            events.publishEvent(OrderNotification.from(order, OrderNotification.Kind.ONLINE_PAYMENT_REVIEW));
        });
    }

    /**
     * Sessions past their hour that no webhook closed (paid → recorded, else expired), and delayed payments whose
     * result webhook may have been lost. Each session runs in its own transaction, so no lock (schedule, order row,
     * invoice counter) is held from one session to the next.
     */
    @Scheduled(fixedDelayString = "PT5M", initialDelayString = "PT1M")
    public void reconcile() {
        Instant cutoff = clock.instant().minus(Duration.ofMinutes(2));
        java.util.Set<UUID> due = new java.util.LinkedHashSet<>();
        payments.findByStatusAndExpiresAtBefore(OnlinePaymentStatus.OPEN, cutoff).forEach(p -> due.add(p.getId()));
        payments.findByStatus(OnlinePaymentStatus.PROCESSING).forEach(p -> due.add(p.getId()));
        for (UUID id : due) {
            try {
                transactions.executeWithoutResult(status -> reconcileOne(id));
            } catch (RuntimeException e) {
                log.warn("Could not reconcile Send link payment {}; will retry", id);
            }
        }
    }

    private void reconcileOne(UUID paymentId) {
        calendarService.lockSchedule();
        OnlinePayment p = payments.findById(paymentId).orElse(null);
        if (p == null) return;
        // Same row lock as the customer form, so neither overwrites the other's change.
        orderRepository.findForHandover(p.getOrder().getId());
        if (p.getStatus() == OnlinePaymentStatus.OPEN) {
            closeAndRecord(p); // chosen because its hour is over; a page closed meanwhile is no longer OPEN
        } else if (p.getStatus() == OnlinePaymentStatus.PROCESSING) {
            JsonNode session = stripe.retrieveSession(p.getStripeSessionId());
            if (session == null) return;
            if ("paid".equals(session.path("payment_status").asString(""))) settle(p, session);
            else if (!"complete".equals(session.path("status").asString(""))) p.setStatus(OnlinePaymentStatus.EXPIRED);
            else if (p.getCreatedAt().isBefore(clock.instant().minus(PROCESSING_LIMIT))) {
                review(p, "delayed payment not confirmed after " + PROCESSING_LIMIT.toDays() + " days");
            }
        }
    }

    /** Job and webhook only (nothing is refused afterwards): expires a page, or records it if Stripe says it was paid. */
    private void closeAndRecord(OnlinePayment p) {
        if (p.getStatus() != OnlinePaymentStatus.OPEN) return;
        String status = stripe.expireOrReconcile(p.getStripeSessionId());
        if ("complete".equals(status)) settle(p, stripe.retrieveSession(p.getStripeSessionId()));
        else p.setStatus(OnlinePaymentStatus.EXPIRED);
    }

    /**
     * Records a completed session. Anything unexpected (amount, currency, a cancelled order, a request that changed or
     * was already settled, i.e. paid twice) is kept for staff to check in Stripe instead of being recorded. A delayed
     * method (complete but unpaid) waits as PROCESSING for async_payment_succeeded or async_payment_failed.
     * The caller holds the schedule lock and read the session and the order after it.
     */
    private void settle(OnlinePayment p, JsonNode session) {
        if (session == null) return;
        // Recorded once. A page marked expired that Stripe reports paid is still money received: settled or reviewed.
        // A review without paidAt (a delayed payment unconfirmed after PROCESSING_LIMIT) holds no money yet: money
        // that arrives later is settled, or reviewed again with an alert.
        if (p.getStatus() == OnlinePaymentStatus.PAID || (p.getStatus() == OnlinePaymentStatus.REVIEW && p.getPaidAt() != null)) return;
        Order order = p.getOrder();
        if (!"paid".equals(session.path("payment_status").asString(""))) {
            if ("complete".equals(session.path("status").asString("")) && p.getStatus() == OnlinePaymentStatus.OPEN) {
                p.setStatus(OnlinePaymentStatus.PROCESSING);
                log.info("Send link payment of order {} is processing (delayed method)", order.getCode());
            }
            return;
        }
        Instant now = clock.instant();
        p.setPaidAt(now);
        long expectedCents = p.getAmount().movePointRight(2).longValueExact();
        boolean amountOk = session.path("amount_total").asLong(-1) == expectedCents
                && "eur".equalsIgnoreCase(session.path("currency").asString(""));
        // Neon, night review: a second page paid while money of another payment waits for review is reviewed too,
        // never recorded on top of money nobody has checked yet (late money of this same payment is still settled).
        // Only while the order is still flagged (Mark reviewed or a recorded payment ends it): late money of this same
        // unconfirmed delayed payment settles, anything else waits for staff.
        boolean otherMoneyInReview = order.isOnlinePaymentReview() && (p.getStatus() != OnlinePaymentStatus.REVIEW
                || payments.findByOrderIdAndStatus(order.getId(), OnlinePaymentStatus.REVIEW).stream()
                        .anyMatch(other -> !other.getId().equals(p.getId()) && other.getPaidAt() != null));
        boolean stillOwed = order.isAwaitingOnlinePayment() && !otherMoneyInReview
                && p.getAmount().compareTo(order.onlineAmountDue()) == 0;
        if (!amountOk || !stillOwed) {
            review(p, "amountOk=" + amountOk + " stillOwed=" + stillOwed + " cancelled=" + order.isCancelled());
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
        // A pay-only link: Stripe asked for the e-mail staff did not have; the confirmation goes there.
        Customer customer = order.getCustomer();
        String stripeEmail = session.path("customer_details").path("email").asString("").trim();
        if (customer != null && blank(customer.getEmail()) && validEmail(stripeEmail)) {
            customer.setEmail(stripeEmail);
            customer.setNoEmail(false); // the customer gave one to Stripe
        }
        // Staff had filled in everything, so the payment completes the order.
        if (!order.isFormSubmitted() && formComplete(order)) order.setFormSubmitted(true);
        for (OnlinePayment other : payments.findByOrderIdAndStatus(order.getId(), OnlinePaymentStatus.OPEN)) {
            if (other == p) continue;
            try {
                closeAndRecord(other);
            } catch (RuntimeException e) {
                log.warn("Could not close another Send link session of order {}; the reconcile job retries", order.getCode());
            }
        }
        events.publishEvent(OrderNotification.from(order, OrderNotification.Kind.ONLINE_PAID));
        log.info("Send link payment of order {} recorded ({} EUR)", order.getCode(), p.getAmount());
    }

    /** A delayed payment of the current request is on its way, so the customer's link waits for it. */
    private boolean processingNow(Order order) {
        return order.isAwaitingOnlinePayment() && order.getOnlinePaymentRequestedAt() != null
                && payments.existsByOrderIdAndStatusAndCreatedAtGreaterThanEqual(order.getId(), OnlinePaymentStatus.PROCESSING,
                        order.getOnlinePaymentRequestedAt());
    }

    private static ApiException processing() {
        return new ConflictException("Your payment is being processed.").code("ONLINE_PAYMENT_PROCESSING");
    }

    /** Keeps a payment for staff to check in Stripe instead of recording it; the order shows in Needs attention. */
    private void review(OnlinePayment p, String reason) {
        Order order = p.getOrder();
        p.setStatus(OnlinePaymentStatus.REVIEW);
        order.setOnlinePaymentReview(true);
        log.error("Send link payment of order {} needs review: {}", order.getCode(), reason);
        // Another page still open could charge the customer again before staff check: closed (best effort; the
        // reconcile job retries, and a page paid meanwhile is reviewed as well).
        for (OnlinePayment other : payments.findByOrderIdAndStatus(order.getId(), OnlinePaymentStatus.OPEN)) {
            if (other == p) continue;
            try {
                closeAndRecord(other);
            } catch (RuntimeException e) {
                log.warn("Could not close another Send link session of order {}; the reconcile job retries", order.getCode());
            }
        }
        events.publishEvent(OrderNotification.from(order, OrderNotification.Kind.ONLINE_PAYMENT_REVIEW));
    }

    // ─── Helpers ────────────────────────────────────────────────────────────

    /** Same lookup and errors as the QR form, so a dead link reads the same everywhere. */
    private Order find(String token) {
        if (token == null || token.length() < 20 || token.length() > 100) throw new ResourceNotFoundException("This link is not valid.");
        return checkLink(orderRepository.findByFormToken(token).orElseThrow(() -> new ResourceNotFoundException("This link is not valid.")));
    }

    private UUID tokenId(String token) {
        if (token == null || token.length() < 20 || token.length() > 100) throw new ResourceNotFoundException("This link is not valid.");
        return orderRepository.findIdByFormToken(token).orElseThrow(() -> new ResourceNotFoundException("This link is not valid."));
    }

    private Order checkLink(Order order) {
        if (order.isCancelled()) throw new ResourceNotFoundException("This order was cancelled.").code("FORM_CANCELLED");
        if (formLinks.isExpired(order)) throw new ResourceNotFoundException("This link has expired.").code("FORM_EXPIRED");
        return order;
    }

    private Order lockedOrder(UUID orderId) {
        return orderRepository.findForHandover(orderId).orElseThrow(() -> new ResourceNotFoundException("Order not found"));
    }

    private PayViewDto payView(Order order) {
        BigDecimal paid = order.getAmountPaid() == null ? BigDecimal.ZERO : order.getAmountPaid();
        BigDecimal due = order.onlineAmountDue();
        String state;
        // Review and a delayed payment outlive the request, so they come before it.
        if (order.getPaymentState() == PaymentState.PAID) state = "settled";
        else if (order.isOnlinePaymentReview()) state = "review";
        else if (processingNow(order)) state = "processing";
        else if (!order.isAwaitingOnlinePayment()) state = "none";
        else state = due.signum() > 0 ? "due" : "changed";
        BigDecimal balanceAfter = order.balanceDue().subtract(due).max(BigDecimal.ZERO);
        return new PayViewDto(order.getCode(), state, order.getOnlinePaymentMode(), due, order.getTotal(), paid, balanceAfter,
                stripe.isConfigured());
    }

    /**
     * True when the QR form has everything the customer submit requires, so the order can start without it. A phone
     * or e-mail staff marked as "none" counts as given.
     */
    static boolean formComplete(Order order) {
        Customer c = order.getCustomer();
        if (c == null || c.publicName().isEmpty()) return false;
        if ((blank(c.getPhone()) && !c.isNoPhone()) || (blank(c.getEmail()) && !c.isNoEmail())) return false;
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

    private static ApiException alreadyPaid() {
        return new ConflictException("This order is already paid.").code("ONLINE_PAYMENT_DONE");
    }

    private static ApiException reviewFirst() {
        return new ConflictException("Check the last online payment in Stripe and mark it reviewed first.").code("ONLINE_PAYMENT_REVIEW");
    }

    private static boolean validEmail(String value) {
        return value.length() <= 254 && value.matches("^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$");
    }

    private static ApiException unavailable() {
        return new StripeClient.ShopUnavailableException().code("ONLINE_PAYMENT_UNAVAILABLE");
    }

    private static boolean blank(String value) {
        return value == null || value.isBlank();
    }
}
