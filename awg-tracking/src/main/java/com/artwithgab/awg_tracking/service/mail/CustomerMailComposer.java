package com.artwithgab.awg_tracking.service.mail;

import com.artwithgab.awg_tracking.config.AwgProperties;
import com.artwithgab.awg_tracking.enums.*;
import com.artwithgab.awg_tracking.model.*;
import com.artwithgab.awg_tracking.repository.MarketDayRepository;
import com.artwithgab.awg_tracking.repository.OrderRepository;
import com.artwithgab.awg_tracking.security.RateLimiter;
import com.artwithgab.awg_tracking.service.CalendarIndex;
import com.artwithgab.awg_tracking.service.OrderNotification;
import com.artwithgab.awg_tracking.support.AustrianPost;
import lombok.RequiredArgsConstructor;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.stereotype.Component;

import java.math.BigDecimal;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.time.*;
import java.time.format.DateTimeFormatter;
import java.util.*;
import java.util.stream.Stream;

/**
 * Chooses at most one customer e-mail per order event and renders it while the order is still loaded.
 * Owner notices stay in {@code NotificationService}. Sending happens after commit, so a rolled-back change
 * never reaches the customer.
 */
@Component
@RequiredArgsConstructor
public class CustomerMailComposer {
    private static final org.slf4j.Logger log = org.slf4j.LoggerFactory.getLogger(CustomerMailComposer.class);
    private static final String[] WEEKDAYS_DE = {"Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"};
    private static final String[] WEEKDAYS_EN = {"Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"};
    private static final String[] MONTHS_DE = {"Jan", "Feb", "März", "Apr", "Mai", "Juni", "Juli", "Aug", "Sep", "Okt", "Nov", "Dez"};
    private static final String[] MONTHS_EN = {"Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"};
    private static final DateTimeFormatter TIME = DateTimeFormatter.ofPattern("HH:mm");

    private final OrderRepository orders;
    private final MarketDayRepository days;
    private final AwgProperties props;
    private final RateLimiter limiter;
    private final ApplicationEventPublisher events;
    private final Clock clock;

    enum Template { CONFIRMED, PAYMENT, READY, SHIPPED, THANKS, ADDRESS, CANCELLED, PICKUP, TRACKING, DELIVERED }

    /**
     * Runs after the order transaction committed, in its own read-only transaction: a problem here can
     * never mark the payment or staff action for rollback.
     */
    @org.springframework.transaction.event.TransactionalEventListener(phase = org.springframework.transaction.event.TransactionPhase.AFTER_COMMIT)
    @org.springframework.transaction.annotation.Transactional(propagation = org.springframework.transaction.annotation.Propagation.REQUIRES_NEW, readOnly = true)
    public void onOrderNotification(OrderNotification event) {
        if (event.unconfirmedWeb() || event.orderId() == null) return;
        try {
            compose(event);
        } catch (RuntimeException e) {
            // A rendering problem must never undo the staff action or the payment that triggered it.
            log.warn("Customer e-mail not composed: kind={} exception={}", event.kind(), e.getClass().getSimpleName());
        }
    }

    private void compose(OrderNotification event) {
        Order order = orders.findById(UUID.fromString(event.orderId())).orElse(null);
        if (order == null) return;
        String email = order.getCustomer() == null ? null : order.getCustomer().getEmail();
        if (email == null || email.isBlank()) return;
        Template template = choose(event, order);
        if (template == null) return;
        // Address edits share a small budget so a customer cannot flood their own inbox.
        if (template == Template.ADDRESS && !limiter.tryAcquire("order-edit-customer-mail", order.getId().toString(), 1, Duration.ofMinutes(15))) return;
        var view = view(order);
        if (template == Template.ADDRESS && view.post() == null) {
            // Legacy Vienna deliveries have no Post data; confirm the saved address all the same.
            view = new CustomerMailTemplates.View(view.en(), view.code(), view.firstName(), view.lines(), view.shippingFee(), view.total(),
                    view.paid(), view.pickup(), new CustomerMailTemplates.Post(null, null, null, address(order.getDeliveryAddress())),
                    view.paymentMethod(), view.today(), view.trackUrl(), view.contactEmail(), view.siteUrl(), view.discount());
        }
        if ((template == Template.PICKUP || template == Template.TRACKING) && (view.post() == null || view.post().trackingNumber() == null)) return;
        var rendered = switch (template) {
            case TRACKING -> CustomerMailTemplates.tracking(view, event.kind() == OrderNotification.Kind.POST_TRACKING_CORRECTED);
            // The parcel's ornaments, not the order's: the rest of a mixed order may still wait at the stall.
            // By hand is told by the event: another device may have undone it before this ran.
            case DELIVERED -> CustomerMailTemplates.delivered(view, event.kind() == OrderNotification.Kind.POST_BY_HAND
                            ? com.artwithgab.awg_tracking.service.PostTrackingService.Delivery.BY_HAND
                            : com.artwithgab.awg_tracking.service.PostTrackingService.delivery(order),
                    order.postItems().size());
            default -> render(template, view);
        };
        events.publishEvent(new CustomerMail(email.trim(), rendered));
    }

    /** Chooses with what was true when the event was published, not with the order as it is after commit. */
    static Template choose(OrderNotification event, Order order) {
        return choose(event.kind(), order, event.onlineHeld(), event.confirmedBefore(), event.confirms());
    }

    /** Same rules with the order's current state (tests and previews). */
    static Template choose(OrderNotification.Kind kind, Order order) {
        return choose(kind, order, order.getOnlinePaymentMode() != null, order.isConfirmationSent(), OrderNotification.confirms(kind, order));
    }

    private static Template choose(OrderNotification.Kind kind, Order order, boolean onlineHeld, boolean confirmedBefore, boolean confirms) {
        return switch (kind) {
            // One order confirmation per order; Send link holds it until the payment (see OrderNotification.confirms).
            case WEB_PAID, SALE_CREATED, FORM_COMPLETED, ORDER_CONFIRMED -> confirms ? Template.CONFIRMED : null;
            case ONLINE_PAID -> confirms ? Template.CONFIRMED : Template.PAYMENT;
            case PAYMENT_CHANGED -> order.getPaymentState() == PaymentState.UNPAID ? null : Template.PAYMENT;
            // Post parcels get "on its way" next; a "ready" mail would only add noise.
            case ALL_FINISHED -> order.getOrderItems().stream().anyMatch(i -> i.getDeliveryKind() != DeliveryKind.POST && !i.isHandedOver())
                    ? Template.READY : null;
            case HANDED_OVER -> Template.THANKS;
            case POST_SHIPPED -> Template.SHIPPED;
            case CANCELLED -> Template.CANCELLED;
            case POST_PICKUP -> Template.PICKUP;
            case POST_TRACKING, POST_TRACKING_CORRECTED -> Template.TRACKING;
            case POST_DELIVERED, POST_BY_HAND -> Template.DELIVERED;
            case POST_BY_HAND_AGAIN -> null;
            // Before the confirmation (held by Send link) an address e-mail would be the customer's first mail.
            case ADDRESS_CHANGED -> order.getDeliveryAddress() == null || (onlineHeld && !confirmedBefore) ? null : Template.ADDRESS;
            case FORM_SUBMITTED, PAYMENT_REVIEW, ONLINE_PAYMENT_REVIEW -> null;
        };
    }

    static CustomerMailTemplates.Rendered render(Template template, CustomerMailTemplates.View view) {
        return switch (template) {
            case CONFIRMED -> CustomerMailTemplates.confirmed(view);
            case PAYMENT -> CustomerMailTemplates.payment(view);
            case READY -> CustomerMailTemplates.ready(view);
            case SHIPPED -> CustomerMailTemplates.shipped(view);
            case THANKS -> CustomerMailTemplates.thanks(view);
            case ADDRESS -> CustomerMailTemplates.address(view);
            case CANCELLED -> CustomerMailTemplates.cancelled(view);
            case PICKUP -> CustomerMailTemplates.pickup(view);
            case TRACKING -> CustomerMailTemplates.tracking(view, false);
            case DELIVERED -> CustomerMailTemplates.delivered(view, com.artwithgab.awg_tracking.service.PostTrackingService.Delivery.HAND, view.lines().size());
        };
    }

    public CustomerMailTemplates.View view(Order order) {
        boolean en = "en".equals(order.getLocale());
        ZoneId zone = ZoneId.of(props.zone());
        var calendar = new CalendarIndex(days.findAllWithMarket(), LocalDateTime.now(clock.withZone(zone)));
        String site = props.shop().publicBaseUrl() == null ? "" : props.shop().publicBaseUrl().replaceAll("/+$", "");
        List<OrderItem> items = order.getOrderItems();
        List<CustomerMailTemplates.Line> lines = items.stream().map(i -> new CustomerMailTemplates.Line(title(i, en), specs(i, en), i.getCost(),
                i.getItemKind() == ItemKind.CUSTOM)).toList();

        CustomerMailTemplates.Pickup pickup = items.stream()
                .filter(i -> i.getDeliveryKind() == DeliveryKind.MARKET || i.getDeliveryKind() == DeliveryKind.DELIVERY)
                .filter(i -> !i.isHandedOver() || order.isHandedOver())
                .min(Comparator.comparing(OrderItem::getHandoffDate, Comparator.nullsLast(Comparator.naturalOrder())))
                .map(i -> pickup(i, order, calendar, en)).orElse(null);

        List<OrderItem> post = order.postItems();
        CustomerMailTemplates.Post parcel = null;
        if (!post.isEmpty()) {
            LocalDate from = post.stream().map(OrderItem::getArrivalFrom).filter(Objects::nonNull).min(Comparator.naturalOrder()).orElse(null);
            LocalDate to = post.stream().map(OrderItem::getArrivalTo).filter(Objects::nonNull).max(Comparator.naturalOrder()).orElse(null);
            String arrival = from == null || to == null ? null : AustrianPost.arrivalRange(from, to, en);
            // A pre-order that has not left yet names its shipping month only (owner, 2026-12-14): no dates.
            LocalDate leaves = post.stream().filter(i -> !i.isHandedOver()).map(OrderItem::getHandoffDate).filter(Objects::nonNull).max(Comparator.naturalOrder()).orElse(null);
            String shipsFrom = order.isPreorder() && leaves != null ? AustrianPost.shipsFrom(leaves, en) : null;
            parcel = new CustomerMailTemplates.Post(shipsFrom != null ? null : arrival, order.getTrackingNumber(), AustrianPost.trackingUrl(order.getTrackingNumber()), address(order.getDeliveryAddress()), shipsFrom);
        }

        String method = order.getPaymentMethod() != null ? order.getPaymentMethod().name()
                : order.getSource() == OrderSource.WEB ? "STRIPE" : null;
        LocalDate today = LocalDate.now(clock.withZone(zone));
        return new CustomerMailTemplates.View(en, order.getCode(), firstName(order.getCustomer()), lines,
                post.isEmpty() ? null : order.getDeliveryFee(), nz(order.getTotal()), nz(order.getAmountPaid()), pickup, parcel, method,
                en ? today.getDayOfMonth() + " " + MONTHS_EN[today.getMonthValue() - 1] + " " + today.getYear()
                        : String.format("%02d.%02d.%d", today.getDayOfMonth(), today.getMonthValue(), today.getYear()),
                site + "/track/" + URLEncoder.encode(order.getCode(), StandardCharsets.UTF_8),
                props.mail().contactEmail(), site, order.getDiscount());
    }

    private CustomerMailTemplates.Pickup pickup(OrderItem item, Order order, CalendarIndex calendar, boolean en) {
        String when = day(item.getHandoffDate(), en);
        if (item.getDeliveryKind() == DeliveryKind.DELIVERY) {
            String window = TIME.format(props.shop().deliveryWindowStart()) + "–" + TIME.format(props.shop().deliveryWindowEnd());
            return new CustomerMailTemplates.Pickup(when + " · " + window, address(order.getDeliveryAddress()), null);
        }
        if (item.getPickUpTime() != null) when += (en ? " · from " : " · ab ") + TIME.format(item.getPickUpTime());
        Optional<MarketDay> day = calendar.pickupDay(item).filter(d -> d.getMarket().getKind() == MarketKind.MARKET);
        String market = day.map(d -> d.getMarket().getName()).orElse(en ? "Our stall" : "Unser Stand");
        Integer stall = day.map(d -> d.getMarket().getStall()).orElse(null);
        String place = market + (stall == null ? "" : (en ? ", stall " : ", Stand ") + stall);
        String maps = "https://www.google.com/maps/search/?api=1&query=" + URLEncoder.encode(market + ", Wien", StandardCharsets.UTF_8);
        return new CustomerMailTemplates.Pickup(when, place, maps);
    }

    static String day(LocalDate date, boolean en) {
        if (date == null) return "";
        int weekday = date.getDayOfWeek().getValue() - 1;
        return en ? WEEKDAYS_EN[weekday] + " " + date.getDayOfMonth() + " " + MONTHS_EN[date.getMonthValue() - 1]
                : WEEKDAYS_DE[weekday] + " " + date.getDayOfMonth() + ". " + MONTHS_DE[date.getMonthValue() - 1];
    }

    private static String title(OrderItem item, boolean en) {
        if (item.getItemKind() == ItemKind.CUSTOM) return en ? "Custom ornament" : "Personalisierte Kugel";
        String number = item.getMarketOrnamentId();
        return (en ? "Finished ornament" : "Fertige Kugel") + (number == null ? "" : " " + number);
    }

    /** The details of one ornament as labelled rows: size, colour with finish, and the name on the back. */
    private static List<CustomerMailTemplates.Spec> specs(OrderItem item, boolean en) {
        List<CustomerMailTemplates.Spec> specs = new ArrayList<>();
        if (item.getOrnamentSize() != null) {
            specs.add(new CustomerMailTemplates.Spec(en ? "Size" : "Größe", com.artwithgab.awg_tracking.service.OrnamentSizeLabels.label(item.getOrnamentSize(), en)));
        }
        String finish = item.getCustomFinish() == null ? null
                : item.getCustomFinish() == CustomFinish.SHINY ? (en ? "Shiny" : "Glänzend") : (en ? "Matte" : "Matt");
        if (item.getCustomColor() != null) {
            specs.add(new CustomerMailTemplates.Spec(en ? "Colour" : "Farbe", color(item.getCustomColor(), en) + (finish == null ? "" : " · " + finish),
                    item.getCustomColor().name().toLowerCase(java.util.Locale.ROOT)));
        } else if (finish != null) {
            specs.add(new CustomerMailTemplates.Spec(en ? "Finish" : "Oberfläche", finish));
        }
        if (item.isWithName()) {
            String name = item.getNameInOrnament();
            // Booked with a name the customer has not written into the form yet.
            specs.add(new CustomerMailTemplates.Spec("Name", name == null || name.isBlank() ? (en ? "not given yet" : "noch offen") : name));
        }
        return specs;
    }

    private static String color(CustomColor color, boolean en) {
        return switch (color) {
            case RED -> en ? "Red" : "Rot";
            case GREEN -> en ? "Green" : "Grün";
            case BEIGE -> "Beige";
            case WHITE -> en ? "White" : "Weiß";
            case GREY -> en ? "Grey" : "Grau";
        };
    }

    private static String address(Address a) {
        if (a == null) return null;
        String street = Stream.of(a.getLine1(), a.getLine2()).filter(s -> s != null && !s.isBlank()).reduce((x, y) -> x + "/" + y).orElse("");
        return street + "\n" + Stream.of(a.getPostalCode(), a.getCity()).filter(s -> s != null && !s.isBlank()).reduce((x, y) -> x + " " + y).orElse("");
    }

    /** Stall sales without a name are stored as "Walk-in": greet them without it. */
    private static String firstName(Customer customer) {
        String name = customer == null || customer.getName() == null ? "" : customer.getName().trim();
        if (name.isEmpty() || name.equalsIgnoreCase(Customer.PLACEHOLDER_NAME)) return "";
        return name.split("\\s+")[0];
    }

    private static BigDecimal nz(BigDecimal value) { return value == null ? BigDecimal.ZERO : value; }
}
