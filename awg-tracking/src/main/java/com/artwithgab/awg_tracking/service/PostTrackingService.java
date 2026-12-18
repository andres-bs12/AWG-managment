package com.artwithgab.awg_tracking.service;

import com.artwithgab.awg_tracking.config.AwgProperties;
import com.artwithgab.awg_tracking.dto.order.ShipmentsDto;
import com.artwithgab.awg_tracking.model.Order;
import com.artwithgab.awg_tracking.model.OrderItem;
import com.artwithgab.awg_tracking.repository.OrderRepository;
import com.artwithgab.awg_tracking.support.AustrianPost;
import com.artwithgab.awg_tracking.support.PostTrackingClient;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.locks.ReentrantLock;

/**
 * Follows the parcels that left by Post (owner, 2026-12-18). A few times a day it asks post.at about every parcel
 * with a tracking number that is not delivered yet, stores the state on the order and, when any parcel changed,
 * e-mails the owner one summary. Staff can also ask for a check from the Sent list.
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class PostTrackingService {
    /** Parcels older than this are not checked any more (a lost parcel is a phone call to Post, not a poll). */
    static final Duration FOLLOW_FOR = Duration.ofDays(30);
    /** A staff "Check now" within this time of the last check reads the stored state. */
    static final Duration MIN_INTERVAL = Duration.ofMinutes(2);
    /** A staff "Check now" answers within this time (the proxy gives up after 100 s); the rest waits for the next round. */
    static final Duration ON_DEMAND_BUDGET = Duration.ofSeconds(25);
    /** A scheduled round gives the shared scheduler thread back after this time. */
    static final Duration SCHEDULED_BUDGET = Duration.ofMinutes(2);
    static final int MAX_FAILURES_IN_A_ROW = 3;
    /** States someone has to act on. */
    static final Set<String> ATTENTION = Set.of("notReachable", "readyForPickUp", "returnToSender", "returned", "rejected");
    private static final Map<String, String> STAFF_TEXT = Map.of(
            "aviso", "Announced",
            "deliveryHandOver", "Handed to Post",
            "inDistribution", "On the way",
            "inDelivery", "Out for delivery",
            "notReachable", "Customer not reached",
            "readyForPickUp", "At the post office",
            "delivered", "Delivered");

    private final OrderRepository orders;
    private final PostTrackingClient client;
    private final NotificationService notifications;
    private final AwgProperties props;
    private final TransactionTemplate tx;
    private final Clock clock;
    private final ReentrantLock running = new ReentrantLock();
    private volatile Instant lastRun;
    @Value("${awg.post-tracking.enabled:true}") private boolean enabled;
    @Value("${awg.post-tracking.pause-ms:500}") private long pauseMs;

    /** A status change worth telling the owner about. */
    public record Change(String code, String customerName, String before, String after, String place, Instant at, boolean attention) {
    }

    @Scheduled(cron = "${awg.post-tracking.cron:0 0 9,13,18 * * *}", zone = "Europe/Vienna")
    public void scheduled() {
        // Bounded: the scheduler has one thread, shared with checkout expiry, invoice retries and Stripe checks.
        if (enabled) check(true, SCHEDULED_BUDGET);
    }

    /**
     * Staff "Check now": checks unless a check ran moments ago; while another check runs, waits for it (within the
     * budget) so the answer is fresh. Returns the lists.
     */
    public ShipmentsDto checkNow() {
        Instant last = lastRun;
        if (enabled && (last == null || last.plus(MIN_INTERVAL).isBefore(clock.instant()))) {
            try {
                if (running.tryLock(ON_DEMAND_BUDGET.toSeconds(), java.util.concurrent.TimeUnit.SECONDS)) {
                    running.unlock();
                    last = lastRun;
                    if (last == null || last.plus(MIN_INTERVAL).isBefore(clock.instant())) check(true, ON_DEMAND_BUDGET);
                }
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
            }
        }
        return list();
    }

    /** Checks every parcel still on its way; returns the changes (also e-mailed when {@code notify}). */
    public List<Change> check(boolean notify) {
        return check(notify, null);
    }

    /**
     * With a {@code budget}, stops asking post.at when it runs out; the least recently checked parcels go first, so
     * the rest are next. Three failed lookups in a row mean post.at is down or changed: the round stops.
     */
    List<Change> check(boolean notify, Duration budget) {
        long deadline = budget == null ? Long.MAX_VALUE : System.nanoTime() + budget.toNanos();
        if (!running.tryLock()) return List.of();
        List<Change> changes = new ArrayList<>();
        try {
            Instant now = clock.instant();
            List<UUID> due = tx.execute(s -> orders.findPostHandedOver().stream()
                    .filter(o -> follow(o, now))
                    .sorted(Comparator.comparing(Order::getPostCheckedAt, Comparator.nullsFirst(Comparator.naturalOrder())))
                    .map(Order::getId).toList());
            int failures = 0;
            for (int i = 0; i < due.size() && failures < MAX_FAILURES_IN_A_ROW; i++) {
                if (System.nanoTime() > deadline) break;
                if (i > 0) pause();
                UUID id = due.get(i);
                try {
                    String number = tx.execute(s -> orders.findById(id).map(Order::getTrackingNumber).orElse(null));
                    if (number == null) continue;
                    PostTrackingClient.Lookup lookup = client.fetch(number);
                    if (!lookup.reached()) {
                        failures++;
                        continue;
                    }
                    failures = 0;
                    // The order may have been taken back, cancelled or given another number while post.at answered.
                    Change change = tx.execute(s -> orders.findById(id)
                            .filter(o -> number.equalsIgnoreCase(o.getTrackingNumber()) && follow(o, clock.instant()))
                            .map(o -> apply(o, lookup.status(), clock.instant()))
                            .orElse(null));
                    if (change != null) changes.add(change);
                } catch (RuntimeException e) {
                    failures++;
                    log.warn("Post tracking: could not check order {}: {}", id, e.getClass().getSimpleName());
                }
            }
            if (failures >= MAX_FAILURES_IN_A_ROW) log.warn("Post tracking: post.at failed {} times in a row; the round stopped", failures);
            lastRun = clock.instant();
        } finally {
            running.unlock();
        }
        if (notify && !changes.isEmpty()) {
            try {
                notifyOwner(changes);
            } catch (RuntimeException e) {
                log.warn("Post tracking: owner update not sent: {}", e.getClass().getSimpleName());
            }
        }
        return changes;
    }

    /** Followed: an active parcel that left with a number, not delivered, sent less than {@link #FOLLOW_FOR} ago. */
    private boolean follow(Order o, Instant now) {
        if (o.isCancelled() || o.getAnonymizedAt() != null) return false;
        if (o.getTrackingNumber() == null || o.getPostDeliveredAt() != null || !o.isPostShipped()) return false;
        LocalDate sent = sentOn(o, ZoneId.of(props.zone()));
        return sent == null || !sent.isBefore(LocalDate.ofInstant(now, ZoneId.of(props.zone())).minusDays(FOLLOW_FOR.toDays()));
    }

    /**
     * When the parcel left: the order's hand-over time when the parcel was all of it; with a market pickup in the same
     * order (whose collection sets that time later), the Post day of the parcel.
     */
    static LocalDate sentOn(Order o, ZoneId zone) {
        boolean onlyPost = o.getOrderItems().stream().allMatch(i -> i.getDeliveryKind() == com.artwithgab.awg_tracking.enums.DeliveryKind.POST);
        if (onlyPost && o.getHandedOverAt() != null) return LocalDate.ofInstant(o.getHandedOverAt(), zone);
        return o.postItems().stream().map(OrderItem::getHandoffDate).filter(Objects::nonNull).max(Comparator.naturalOrder()).orElse(null);
    }

    /** Stores what post.at said; a change of state (not of a scan inside the same state) is reported. */
    static Change apply(Order o, PostTrackingClient.Status status, Instant now) {
        o.setPostCheckedAt(now);
        if (status == null) return null;
        String before = o.getPostStatusKey();
        o.setPostStatusKey(status.key());
        o.setPostStatusLabel(status.label());
        o.setPostStatusPlace(status.place());
        if (status.at() != null) o.setPostStatusAt(status.at());
        if (status.delivered() && o.getPostDeliveredAt() == null) o.setPostDeliveredAt(status.at() == null ? now : status.at());
        if (Objects.equals(before, status.key())) return null;
        return new Change(o.getCode(), o.getCustomer() == null ? "" : o.getCustomer().getName(),
                before == null ? null : staffText(before, null), staffText(status.key(), status.label()),
                status.place(), status.at(), needsAttention(status.key()));
    }

    /** Set.of rejects a null lookup, and a parcel post.at does not know yet has no key. */
    static boolean needsAttention(String key) {
        return key != null && ATTENTION.contains(key);
    }

    static String staffText(String key, String label) {
        if (key == null) return null;
        return STAFF_TEXT.getOrDefault(key, label == null ? key : label);
    }

    public ShipmentsDto list() {
        return tx.execute(s -> {
            ZoneId zone = ZoneId.of(props.zone());
            LocalDate today = LocalDate.now(clock.withZone(zone));
            List<ShipmentsDto.Row> rows = orders.findPostHandedOver().stream()
                    .filter(Order::isPostShipped)
                    .map(o -> row(o, zone))
                    .toList();
            int late = (int) orders.findPostNotHandedBefore(today).stream()
                    .filter(o -> !o.isUnconfirmedWeb()).count();
            Instant checked = rows.stream().map(ShipmentsDto.Row::checkedAt).filter(Objects::nonNull)
                    .max(Comparator.naturalOrder()).orElse(null);
            List<ShipmentsDto.Row> sent = rows.stream().filter(r -> r.deliveredAt() == null)
                    .sorted(Comparator.comparing(ShipmentsDto.Row::attention).reversed()
                            .thenComparing(ShipmentsDto.Row::sentOn, Comparator.nullsLast(Comparator.naturalOrder())))
                    .toList();
            List<ShipmentsDto.Row> delivered = rows.stream().filter(r -> r.deliveredAt() != null)
                    .sorted(Comparator.comparing(ShipmentsDto.Row::deliveredAt).reversed())
                    .toList();
            return new ShipmentsDto(today, late, checked, sent, delivered);
        });
    }

    /**
     * A parcel still at home: its Post day, whether that day passed, whether every ornament in it is painted, and the
     * postcode and city it goes to (enough to match a Post receipt, never the street).
     */
    public record ToShip(String code, String customerName, LocalDate postDay, boolean late, boolean ready, boolean preorder,
                         String city, int ornaments) {
    }

    /** Orders with a Post ornament not handed to Post yet, by Post day. */
    public List<ToShip> toShip() {
        return tx.execute(s -> {
            LocalDate today = LocalDate.now(clock.withZone(ZoneId.of(props.zone())));
            return orders.findPostNotHanded().stream()
                    .filter(o -> !o.isUnconfirmedWeb())
                    .map(o -> {
                        List<OrderItem> waiting = o.postItems().stream().filter(i -> !i.isHandedOver()).toList();
                        LocalDate day = waiting.stream().map(OrderItem::getHandoffDate).filter(Objects::nonNull)
                                .min(Comparator.naturalOrder()).orElse(null);
                        boolean ready = waiting.stream().allMatch(i -> i.getProductionStatus() == com.artwithgab.awg_tracking.enums.ProductionStatus.FINISHED);
                        return new ToShip(o.getCode(), o.getCustomer() == null ? "" : o.getCustomer().getName(), day,
                                day != null && day.isBefore(today), ready, o.isPreorder(), cityOf(o), waiting.size());
                    })
                    .sorted(Comparator.comparing(ToShip::postDay, Comparator.nullsLast(Comparator.naturalOrder())).thenComparing(ToShip::code))
                    .toList();
        });
    }

    /** post.at's last state key stored on an order (e.g. "delivered"), or null. */
    public String reportedState(UUID orderId) {
        return tx.execute(s -> orders.findById(orderId).map(Order::getPostStatusKey).orElse(null));
    }

    /** The code of another active order that already has this tracking number, if any. */
    public java.util.Optional<String> trackingNumberUsedBy(String number, String exceptCode) {
        return tx.execute(s -> orders.findByTrackingNumberIgnoreCaseAndStatusNot(number, "CANCELLED").stream()
                .map(Order::getCode).filter(code -> !code.equalsIgnoreCase(exceptCode)).findFirst());
    }

    private static String cityOf(Order o) {
        var address = o.getDeliveryAddress();
        if (address == null) return null;
        String city = String.join(" ", java.util.stream.Stream.of(address.getPostalCode(), address.getCity())
                .filter(v -> v != null && !v.isBlank()).toList());
        return city.isBlank() ? null : city;
    }

    private static ShipmentsDto.Row row(Order o, ZoneId zone) {
        List<OrderItem> post = o.postItems();
        LocalDate sentOn = sentOn(o, zone);
        String city = cityOf(o);
        boolean attention = o.getPostDeliveredAt() == null
                && (o.getTrackingNumber() == null || needsAttention(o.getPostStatusKey()));
        return new ShipmentsDto.Row(o.getId().toString(), o.getCode(), o.getCustomer() == null ? "" : o.getCustomer().getName(),
                post.size(), city, sentOn,
                o.getTrackingNumber(), AustrianPost.trackingUrl(o.getTrackingNumber()),
                o.getPostStatusKey(), staffText(o.getPostStatusKey(), o.getPostStatusLabel()), o.getPostStatusPlace(), o.getPostStatusAt(),
                o.getPostCheckedAt(), o.getPostDeliveredAt(), attention);
    }

    private void notifyOwner(List<Change> changes) {
        int late = tx.execute(s -> {
            LocalDate today = LocalDate.now(clock.withZone(ZoneId.of(props.zone())));
            return (int) orders.findPostNotHandedBefore(today).stream().filter(o -> !o.isUnconfirmedWeb()).count();
        });
        String site = props.shop() == null ? null : props.shop().publicBaseUrl();
        String base = site == null ? "" : site.trim().replaceAll("/+$", "");
        notifications.sendShipmentUpdate(changes, late, base + "/staff/deliveries?kind=post&ship=sent", ZoneId.of(props.zone()));
    }

    private void pause() {
        if (pauseMs <= 0) return;
        try {
            Thread.sleep(pauseMs);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }
}
