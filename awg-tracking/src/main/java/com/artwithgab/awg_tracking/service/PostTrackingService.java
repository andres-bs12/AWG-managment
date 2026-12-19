package com.artwithgab.awg_tracking.service;

import com.artwithgab.awg_tracking.config.AwgProperties;
import com.artwithgab.awg_tracking.dto.order.ParcelDto;
import com.artwithgab.awg_tracking.dto.order.ShipmentsDto;
import com.artwithgab.awg_tracking.enums.ItemKind;
import com.artwithgab.awg_tracking.enums.ProductionStatus;
import com.artwithgab.awg_tracking.exception.BadRequestException;
import com.artwithgab.awg_tracking.exception.ConflictException;
import com.artwithgab.awg_tracking.exception.ResourceNotFoundException;
import com.artwithgab.awg_tracking.model.Order;
import com.artwithgab.awg_tracking.model.OrderItem;
import com.artwithgab.awg_tracking.repository.OrderRepository;
import com.artwithgab.awg_tracking.support.AustrianPost;
import com.artwithgab.awg_tracking.support.PostTrackingClient;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.locks.ReentrantLock;
import java.util.stream.Stream;

/**
 * Follows the parcels that left by Post (owner, 2026-12-18). Every hour of the day it asks post.at about every parcel
 * with a tracking number that is not delivered yet and stores the state on the order. From that state:
 * <ul>
 * <li>the customer gets at most one e-mail per event and tracking number: the number once post.at knows it (when it
 * was not in the "on its way" e-mail), "waits at the post office" once, and one e-mail after delivery;</li>
 * <li>the owner gets one summary when a parcel changed state or needs him (customer not reached, at the post office,
 * still uncollected, no movement, coming back or in a state the app does not know, post.at not answering).</li>
 * </ul>
 * Staff can also ask for a check from the Sent list.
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
    /** This many rounds in a row without one answer from post.at: the owner is told the states may be old. */
    static final int FAILED_ROUNDS_BEFORE_ALERT = 3;

    static final String NOT_REACHABLE = "notReachable";
    static final String READY_FOR_PICKUP = "readyForPickUp";
    /** The states of a parcel on its way to the customer. Any other key is a state the app has no name for. */
    static final Set<String> ON_COURSE = Set.of("aviso", "deliveryHandOver", "inDistribution", "inDelivery",
            NOT_REACHABLE, READY_FOR_PICKUP, "delivered", Order.BY_HAND, Order.CLOSED);
    private static final Map<String, String> STAFF_TEXT = Map.of(
            "aviso", "Announced",
            "deliveryHandOver", "Handed to Post",
            "inDistribution", "On the way",
            "inDelivery", "Out for delivery",
            NOT_REACHABLE, "Not reached",
            READY_FOR_PICKUP, "At post office",
            "delivered", "Delivered",
            Order.BY_HAND, "By hand",
            Order.CLOSED, "Delivered");

    /** Handed to the recipient in person: the after-delivery e-mail waits this long ("how do you like it?"). */
    static final Duration IN_PERSON_MAIL_AFTER = Duration.ofHours(3);
    /** A delivery older than this (first round after a deploy, a number added late) is not written about any more. */
    static final Duration DELIVERY_MAIL_WITHIN = Duration.ofHours(72);
    /** After-delivery e-mails go out from this hour to before that one (Vienna). */
    static final int MAIL_FROM_HOUR = 8, MAIL_BEFORE_HOUR = 21;
    /** No new scan for this long: the owner is told once. */
    static final Duration STALLED_AFTER = Duration.ofDays(4);
    /** Waiting at the post office for this long: the owner is told once more (it goes back if nobody collects it). */
    static final Duration UNCOLLECTED_AFTER = Duration.ofDays(5);
    public static final int NOTE_MAX = 300;
    private static final DateTimeFormatter DAY = DateTimeFormatter.ofPattern("d MMM", Locale.UK);

    private final OrderRepository orders;
    private final PostTrackingClient client;
    private final NotificationService notifications;
    private final AwgProperties props;
    private final TransactionTemplate tx;
    private final Clock clock;
    private final ApplicationEventPublisher events;
    private final ReentrantLock running = new ReentrantLock();
    private volatile Instant lastRun;
    /** Rounds in a row in which post.at answered nothing; written under {@link #running}. */
    private volatile int failedRounds;
    @Value("${awg.post-tracking.enabled:true}") private boolean enabled;
    @Value("${awg.post-tracking.pause-ms:500}") private long pauseMs;

    /** A change worth telling the owner about: a new state, or a parcel that now needs him. */
    public record Change(String code, String customerName, String before, String after, String place, Instant at, boolean attention) {
    }

    @Scheduled(cron = "${awg.post-tracking.cron:0 0 6-21 * * *}", zone = "Europe/Vienna")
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
        boolean down = false;
        try {
            Instant now = clock.instant();
            List<UUID> due = tx.execute(s -> orders.findPostHandedOver().stream()
                    .filter(o -> follow(o, now))
                    .sorted(Comparator.comparing(Order::getPostCheckedAt, Comparator.nullsFirst(Comparator.naturalOrder())))
                    .map(Order::getId).toList());
            int failures = 0, answered = 0, asked = 0;
            for (int i = 0; i < due.size() && failures < MAX_FAILURES_IN_A_ROW; i++) {
                if (budget != null && System.nanoTime() - deadline > 0) break;
                if (i > 0) pause();
                UUID id = due.get(i);
                try {
                    String number = tx.execute(s -> orders.findById(id).map(Order::getTrackingNumber).orElse(null));
                    if (number == null) continue;
                    asked++;
                    PostTrackingClient.Lookup lookup = client.fetch(number);
                    if (!lookup.reached()) {
                        failures++;
                        continue;
                    }
                    failures = 0;
                    answered++;
                    // The order may have been taken back, cancelled or given another number while post.at answered.
                    List<Change> found = tx.execute(s -> orders.findById(id)
                            .filter(o -> number.equalsIgnoreCase(o.getTrackingNumber()) && follow(o, clock.instant()))
                            .map(o -> record(o, lookup.status(), clock.instant()))
                            .orElse(List.of()));
                    changes.addAll(found);
                } catch (RuntimeException e) {
                    failures++;
                    log.warn("Post tracking: could not check order {}: {}", id, e.getClass().getSimpleName());
                }
            }
            if (failures >= MAX_FAILURES_IN_A_ROW) log.warn("Post tracking: post.at failed {} times in a row; the round stopped", failures);
            if (asked > 0 && answered == 0) {
                int failed = failedRounds + 1;
                failedRounds = failed;
                down = failed == FAILED_ROUNDS_BEFORE_ALERT;
            } else if (answered > 0) {
                failedRounds = 0;
            }
            try {
                mailDeliveries(clock.instant());
            } catch (RuntimeException e) {
                log.warn("Post tracking: after-delivery e-mails not prepared: {}", e.getClass().getSimpleName());
            }
            lastRun = clock.instant();
        } finally {
            running.unlock();
        }
        if (notify) {
            try {
                if (!changes.isEmpty()) notifyOwner(changes);
                if (down) notifications.sendTrackingDown(listLink());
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
        LocalDate sent = sentOn(o, zone());
        return sent == null || !sent.isBefore(LocalDate.ofInstant(now, zone()).minusDays(FOLLOW_FOR.toDays()));
    }

    private ZoneId zone() {
        return ZoneId.of(props.zone());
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

    /** One answer of post.at for one parcel: stores it, writes to the customer if it is their turn, lists what the owner must hear. */
    private List<Change> record(Order o, PostTrackingClient.Status status, Instant now) {
        List<Change> out = new ArrayList<>();
        Change change = apply(o, status, now);
        // A number post.at does not know (yet) may be a typo: nothing goes to the customer for it.
        if (status != null) tellCustomer(o, now);
        String reason = reason(o, now, zone());
        boolean overdue = ("stalled".equals(reason) || "uncollected".equals(reason)) && !reason.equals(o.getPostOwnerAlert());
        String late = null;
        if (overdue) {
            o.setPostOwnerAlert(reason);
            Instant since = lastMovement(o, zone());
            late = ("stalled".equals(reason) ? "no movement" : "still at the post office") + (since == null ? "" : " since " + DAY.format(since.atZone(zone())));
        }
        // "Needs attention" means the same in the owner's e-mail and in the list: a reason to act. One line per
        // parcel: a returned parcel never reads "Delivered", and a late one says so on its own line of state.
        if (change != null) {
            String after = "returned".equals(reason) ? "Returned (" + change.after() + ")" : late == null ? change.after() : change.after() + ", " + late;
            out.add(new Change(change.code(), change.customerName(), change.before(), after, change.place(), change.at(), reason != null));
        } else if (late != null) {
            out.add(new Change(o.getCode(), name(o), null, late.substring(0, 1).toUpperCase(Locale.ROOT) + late.substring(1), o.getPostStatusPlace(), null, true));
        }
        return out;
    }

    private static String name(Order o) {
        return o.getCustomer() == null ? "" : o.getCustomer().getName();
    }

    /** Stores what post.at said; a change of state (not of a scan inside the same state) is reported. */
    static Change apply(Order o, PostTrackingClient.Status status, Instant now) {
        o.setPostCheckedAt(now);
        if (status == null) return null;
        String before = o.getPostStatusKey();
        o.setPostStatusKey(status.key());
        o.setPostStatusLabel(status.label());
        o.setPostStatusDetail(status.detail());
        o.setPostStatusPlace(status.place());
        if (status.at() != null) o.setPostStatusAt(status.at());
        // Sticky: a parcel that turned back stays "returned" whatever it reports next, until its number changes.
        boolean turnedBack = status.returning() && !o.isPostOffCourse();
        if (status.returning()) o.setPostOffCourse(true);
        if (status.delivered() && o.getPostDeliveredAt() == null) o.setPostDeliveredAt(status.at() == null ? now : status.at());
        // Turning back is news even inside the same state (a second scan of "on the way" that says "back to sender").
        if (Objects.equals(before, status.key()) && !turnedBack) return null;
        o.setPostOwnerAlert(null);
        return new Change(o.getCode(), name(o),
                before == null ? null : staffText(before, null), staffText(status.key(), status.label()),
                status.place(), status.at(), false);
    }

    /** post.at's current state has no name in the app (not sticky: it may be one stop on a normal journey). */
    private static boolean unknownState(Order o) {
        return o.getPostStatusKey() != null && !ON_COURSE.contains(o.getPostStatusKey());
    }

    /** Coming back, or somewhere the app does not understand: the customer is not written to. */
    private static boolean offCourse(Order o) {
        return o.isPostOffCourse() || unknownState(o);
    }

    private static boolean hasEmail(Order o) {
        return o.getCustomer() != null && o.getCustomer().getEmail() != null && !o.getCustomer().getEmail().isBlank();
    }

    /** The customer was e-mailed that this parcel waits at the post office. */
    private static boolean pickupMailed(Order o) {
        return o.isPostNumberTold() && o.getPostPickupMailedAt() != null;
    }

    /**
     * Customer e-mails while the parcel travels, sent after commit (CustomerMailComposer), once per tracking number:
     * "waits at the post office" (it carries the number too), otherwise the number itself when the customer does not
     * have it yet: it was saved or corrected after "on its way" went out. Waiting for post.at to know the number
     * keeps a typo that staff fix a minute later out of the customer's inbox. Nothing for a parcel off course, and
     * nothing is recorded as told for a customer without an e-mail address (the list then asks staff to call).
     */
    private void tellCustomer(Order o, Instant now) {
        if (!hasEmail(o) || offCourse(o) || o.getPostDeliveredAt() != null) return;
        if (READY_FOR_PICKUP.equals(o.getPostStatusKey())) {
            if (pickupMailed(o)) return;
            boolean told = parcelAlreadyTold(o, PostTrackingService::pickupMailed);
            o.markPostNumberTold();
            o.setPostPickupMailedAt(now);
            if (!told) events.publishEvent(OrderNotification.from(o, OrderNotification.Kind.POST_PICKUP));
            return;
        }
        if (o.isPostNumberTold()) return;
        boolean told = parcelAlreadyTold(o, Order::isPostNumberTold);
        boolean corrected = o.getPostMailNumber() != null;
        o.markPostNumberTold();
        if (!told) {
            events.publishEvent(OrderNotification.from(o, corrected ? OrderNotification.Kind.POST_TRACKING_CORRECTED : OrderNotification.Kind.POST_TRACKING));
        }
    }

    /**
     * The one e-mail after delivery ("delivered, and how; how do you like it, follow and tag me"): three hours after
     * the customer got it in their hands, at once when it was left for them (they may not know it is in the letterbox).
     * Only by day, only for a delivery post.at dated, and never for a parcel off course.
     */
    private void mailDeliveries(Instant now) {
        int hour = now.atZone(zone()).getHour();
        if (hour < MAIL_FROM_HOUR || hour >= MAIL_BEFORE_HOUR) return;
        List<UUID> recent = tx.execute(s -> orders.findPostDeliveredSince(now.minus(DELIVERY_MAIL_WITHIN)).stream().map(Order::getId).toList());
        // One transaction per parcel: a problem with one order never holds back the e-mails of the others.
        for (UUID id : recent) {
            try {
                tx.executeWithoutResult(s -> orders.findById(id).ifPresent(o -> mailDelivery(o, now)));
            } catch (RuntimeException e) {
                log.warn("Post tracking: after-delivery e-mail not prepared for order {}: {}", id, e.getClass().getSimpleName());
            }
        }
    }

    private void mailDelivery(Order o, Instant now) {
        if (o.isCancelled() || o.getAnonymizedAt() != null || o.getPostDeliveredAt() == null) return;
        if (!hasEmail(o) || offCourse(o) || !o.isPostShipped() || o.getTrackingNumber() == null) return;
        if (deliveryMailed(o)) return;
        // "Delivered" without a time of its own was stamped with the time of the check: it may be weeks old.
        if (o.getPostStatusAt() == null || !o.getPostStatusAt().equals(o.getPostDeliveredAt())) return;
        if (o.getPostDeliveredAt().isBefore(now.minus(DELIVERY_MAIL_WITHIN))) return;
        Instant due = delivery(o).inHand() ? o.getPostDeliveredAt().plus(IN_PERSON_MAIL_AFTER) : o.getPostDeliveredAt();
        if (now.isBefore(due)) return;
        boolean told = parcelAlreadyTold(o, PostTrackingService::deliveryMailed);
        o.markPostNumberTold();
        o.setPostDeliveryMailedAt(now);
        if (!told) events.publishEvent(OrderNotification.from(o, OrderNotification.Kind.POST_DELIVERED));
    }

    private static boolean deliveryMailed(Order o) {
        return o.isPostNumberTold() && o.getPostDeliveryMailedAt() != null;
    }

    /** How a delivered parcel reached the customer, read from Post's own line for the delivery. */
    public enum Delivery {
        /** Handed to the recipient. */
        HAND,
        /** Left in the letterbox. */
        MAILBOX,
        /** Left in a parcel box (Empfangsbox). */
        PARCEL_BOX,
        /** Collected by the customer at a Post branch. */
        POST_OFFICE,
        /** Delivered, Post does not say how; also a parcel V30 closed without a number (how it ended is unknown). */
        OTHER,
        /** The owner brought it to the customer himself (no Post scan at all). */
        BY_HAND;

        /** The customer holds it in their hands: they can already say how they like it. */
        public boolean inHand() { return this == HAND || this == POST_OFFICE || this == BY_HAND; }
    }

    /** What the public Track page says about the parcel (see TrackViewDto.parcelState). */
    public static String publicState(Order o) {
        if (o.isDeliveredByHand() || o.isPostClosed()) return "delivered";
        if (o.isPostOffCourse() || o.getTrackingNumber() == null || o.getPostStatusKey() == null) return null;
        return switch (o.getPostStatusKey()) {
            case "delivered" -> "delivered";
            case READY_FOR_PICKUP -> "pickup";
            case "inDelivery" -> "outForDelivery";
            case "inDistribution", NOT_REACHABLE -> "onTheWay";
            default -> null;
        };
    }

    /** Owner, 2026-12-19: the customer reads that it was delivered and how: in hand, in the letterbox or at the Post. */
    public static Delivery delivery(Order o) {
        if (o.isDeliveredByHand()) return Delivery.BY_HAND;
        if (o.isPostClosed()) return Delivery.OTHER;
        String detail = o.getPostStatusDetail() == null ? "" : o.getPostStatusDetail().toLowerCase(Locale.ROOT);
        // Post's own words first; only without them does "it waited at the post office" mean the customer fetched it.
        if (detail.contains("abgeholt")) return Delivery.POST_OFFICE;
        if (detail.contains("briefkasten") || detail.contains("hausbrieffach") || detail.contains("postkasten")) return Delivery.MAILBOX;
        if (detail.contains("empfangsbox") || detail.contains("paketbox")) return Delivery.PARCEL_BOX;
        if (pickupMailed(o)) return Delivery.POST_OFFICE;
        if (detail.contains("an empfänger")) return Delivery.HAND;
        return Delivery.OTHER;
    }

    /**
     * Two orders of one customer can travel in one parcel (same number): the customer reads about one parcel, once.
     * Whichever order is checked first writes the e-mail; the other finds it written ({@code said}) and only records
     * that the customer knows. Orders are handled one after the other, each in its own committed transaction, so the
     * second always sees the first; nothing is recorded as told before an e-mail was really published.
     */
    private boolean parcelAlreadyTold(Order o, java.util.function.Predicate<Order> said) {
        String email = o.getCustomer() == null ? null : o.getCustomer().getEmail();
        if (email == null || email.isBlank() || o.getTrackingNumber() == null) return false;
        return orders.findByTrackingNumberIgnoreCaseAndStatusNot(o.getTrackingNumber(), "CANCELLED").stream()
                .filter(other -> !other.getId().equals(o.getId()) && other.getAnonymizedAt() == null)
                .filter(other -> other.getCustomer() != null && email.trim().equalsIgnoreCase(
                        other.getCustomer().getEmail() == null ? "" : other.getCustomer().getEmail().trim()))
                .anyMatch(said);
    }

    /** When the parcel last moved: post.at's latest scan, or the day it was sent while post.at knows nothing. */
    static Instant lastMovement(Order o, ZoneId zone) {
        if (o.getPostStatusAt() != null) return o.getPostStatusAt();
        LocalDate sent = sentOn(o, zone);
        return sent == null ? null : sent.atStartOfDay(zone).toInstant();
    }

    /**
     * Why a parcel needs staff now, or null. returned (Post says it comes back), unknown (a state the app has no
     * name for), pickup (waits at a post office and the customer could not be e-mailed), uncollected (still
     * there after {@link #UNCOLLECTED_AFTER}), stalled (no scan for {@link #STALLED_AFTER}). A parcel at the post
     * office whose customer was e-mailed, and one the carrier just did not hand over, need nobody yet.
     */
    static String reason(Order o, Instant now, ZoneId zone) {
        if (o.isPostOffCourse()) return "returned";
        if (o.getPostDeliveredAt() != null) return null;
        if (unknownState(o)) return "unknown";
        Instant moved = lastMovement(o, zone);
        if (READY_FOR_PICKUP.equals(o.getPostStatusKey())) {
            if (moved != null && !moved.isAfter(now.minus(UNCOLLECTED_AFTER))) return "uncollected";
            return pickupMailed(o) ? null : "pickup";
        }
        return moved != null && !moved.isAfter(now.minus(STALLED_AFTER)) ? "stalled" : null;
    }

    static String staffText(String key, String label) {
        if (key == null) return null;
        return STAFF_TEXT.getOrDefault(key, label == null ? key : label);
    }

    public ShipmentsDto list() {
        return tx.execute(s -> {
            ZoneId zone = zone();
            Instant now = clock.instant();
            LocalDate today = LocalDate.ofInstant(now, zone);
            List<Order> shipped = orders.findPostHandedOver().stream().filter(Order::isPostShipped).toList();
            List<ShipmentsDto.Row> rows = shipped.stream().map(o -> row(o, now, zone)).toList();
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
            List<ShipmentsDto.ToShipRow> toShipRows = orders.findPostNotHanded().stream()
                    .map(o -> toShipRow(o, today))
                    .filter(Objects::nonNull)
                    .sorted(TO_SHIP_ORDER)
                    .toList();
            return new ShipmentsDto(today, late, checked, failedRounds >= FAILED_ROUNDS_BEFORE_ALERT, sent, delivered, toShipRows);
        });
    }

    /** By Post day (late ones come first), then by when ordered. */
    private static final Comparator<ShipmentsDto.ToShipRow> TO_SHIP_ORDER =
            Comparator.comparing(ShipmentsDto.ToShipRow::postDay, Comparator.nullsLast(Comparator.naturalOrder()))
                    .thenComparing(ShipmentsDto.ToShipRow::createdAt, Comparator.nullsLast(Comparator.naturalOrder()))
                    .thenComparing(ShipmentsDto.ToShipRow::code);

    /**
     * The staff "To ship" row of an order, or null when nothing of it is to ship: no Post ornament at home, or the
     * order is cancelled, anonymized or an unconfirmed web checkout. A parcel that left is never to ship (owner,
     * 2026-12-19: it left with a number, or by hand).
     */
    static ShipmentsDto.ToShipRow toShipRow(Order o, LocalDate today) {
        if (o.isCancelled() || o.getAnonymizedAt() != null || o.isUnconfirmedWeb()) return null;
        List<OrderItem> waiting = o.postItems().stream().filter(i -> !i.isHandedOver()).toList();
        if (waiting.isEmpty()) return null;
        LocalDate day = waiting.stream().map(OrderItem::getHandoffDate).filter(Objects::nonNull)
                .min(Comparator.naturalOrder()).orElse(null);
        List<OrderItem> unpainted = waiting.stream().filter(i -> i.getProductionStatus() != ProductionStatus.FINISHED).toList();
        boolean photos = unpainted.stream().anyMatch(i -> i.getItemKind() == ItemKind.CUSTOM && i.getPhotos().isEmpty());
        boolean backName = unpainted.stream().anyMatch(i -> i.getItemKind() == ItemKind.CUSTOM && i.isWithName()
                && (i.getNameInOrnament() == null || i.getNameInOrnament().isBlank()));
        return new ShipmentsDto.ToShipRow(o.getId().toString(), o.getCode(), name(o), phoneOf(o),
                waiting.stream().map(i -> i.getId().toString()).toList(), waiting.size(),
                petNames(waiting), photoUrl(waiting, o.postItems()), o.getCreatedAt(),
                day, day != null && day.isBefore(today), unpainted.isEmpty(), o.isPreorder(),
                photos, backName,
                !OrderService.hasShippingAddress(o), addressOf(o), cityOf(o),
                arrivalFrom(waiting), arrivalTo(waiting),
                due(o), o.isAwaitingOnlinePayment() || o.isOnlinePaymentReview());
    }

    /**
     * The order page's Post parcel (same rows as the Deliveries lists), or null when the order has no Post ornament,
     * is cancelled, anonymized or an unconfirmed web checkout.
     */
    public static ParcelDto parcel(Order o, Instant now, ZoneId zone) {
        if (o.postItems().isEmpty() || o.isCancelled() || o.getAnonymizedAt() != null) return null;
        ShipmentsDto.ToShipRow toShip = toShipRow(o, LocalDate.ofInstant(now, zone));
        ShipmentsDto.Row shipped = o.isPostShipped() ? row(o, now, zone) : null;
        if (toShip == null && shipped == null) return null;
        String stage = toShip != null ? "toShip" : shipped.deliveredAt() != null ? "delivered" : "inProgress";
        return new ParcelDto(stage, toShip, shipped);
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
            LocalDate today = LocalDate.now(clock.withZone(zone()));
            return orders.findPostNotHanded().stream()
                    .filter(o -> !o.isUnconfirmedWeb())
                    .map(o -> {
                        List<OrderItem> waiting = o.postItems().stream().filter(i -> !i.isHandedOver()).toList();
                        LocalDate day = waiting.stream().map(OrderItem::getHandoffDate).filter(Objects::nonNull)
                                .min(Comparator.naturalOrder()).orElse(null);
                        boolean ready = waiting.stream().allMatch(i -> i.getProductionStatus() == com.artwithgab.awg_tracking.enums.ProductionStatus.FINISHED);
                        return new ToShip(o.getCode(), name(o), day,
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

    /** The staff note saved on the parcel, or null. */
    public String noteOf(UUID orderId) {
        return tx.execute(s -> orders.findById(orderId).map(Order::getPostNote).orElse(null));
    }

    /** The code of another active order that already has this tracking number, if any. */
    public java.util.Optional<String> trackingNumberUsedBy(String number, String exceptCode) {
        return tx.execute(s -> orders.findByTrackingNumberIgnoreCaseAndStatusNot(number, "CANCELLED").stream()
                .map(Order::getCode).filter(code -> !code.equalsIgnoreCase(exceptCode)).findFirst());
    }

    /** A staff note on a parcel that left ("the neighbour took it"); blank removes it. */
    public void saveNote(UUID orderId, String note) {
        String value = note == null || note.isBlank() ? null : note.strip();
        if (value != null && value.length() > NOTE_MAX) {
            throw new BadRequestException("Keep the note under " + NOTE_MAX + " characters.").code("VALIDATION").field("note");
        }
        tx.executeWithoutResult(s -> {
            Order o = orders.findById(orderId).orElseThrow(() -> new ResourceNotFoundException("Order not found"));
            if (o.postItems().isEmpty()) throw new BadRequestException("This order has no Post parcel.").code("VALIDATION");
            if (o.isCancelled()) throw new ConflictException("This order is cancelled.");
            if (o.getAnonymizedAt() != null) throw new ConflictException("The shipment details have expired.");
            // The note shows in Sent and Delivered only.
            if (!o.isPostShipped()) throw new ConflictException("The parcel has not left yet.");
            o.setPostNote(value);
        });
    }

    private static String cityOf(Order o) {
        var address = o.getDeliveryAddress();
        if (address == null) return null;
        String city = String.join(" ", Stream.of(address.getPostalCode(), address.getCity())
                .filter(v -> v != null && !v.isBlank()).toList());
        return city.isBlank() ? null : city;
    }

    /** "Ferrogasse 82, Tür 3 · 1180 Wien": street and door, then postcode and city. */
    private static String addressOf(Order o) {
        var address = o.getDeliveryAddress();
        if (address == null) return null;
        String street = String.join(", ", Stream.of(address.getLine1(), address.getLine2())
                .filter(v -> v != null && !v.isBlank()).map(String::strip).toList());
        String line = String.join(" · ", Stream.of(street, cityOf(o)).filter(v -> v != null && !v.isBlank()).toList());
        return line.isBlank() ? null : line;
    }

    private static ShipmentsDto.Row row(Order o, Instant now, ZoneId zone) {
        String reason = reason(o, now, zone);
        // A parcel that came back was "delivered" to the sender: for the lists it has not arrived.
        Instant delivered = o.isPostOffCourse() ? null : o.getPostDeliveredAt();
        // (An unknown state is never "delivered": that key is known.)
        // By hand there is no number to tell: the thank-you e-mail is the only one.
        boolean told = o.isPostNumberTold() || o.isDeliveredByHand();
        String mail = told && o.getPostDeliveryMailedAt() != null ? "delivery" : pickupMailed(o) ? "pickup" : null;
        Instant mailAt = "delivery".equals(mail) ? o.getPostDeliveryMailedAt() : "pickup".equals(mail) ? o.getPostPickupMailedAt() : null;
        List<OrderItem> items = o.postItems();
        return new ShipmentsDto.Row(o.getId().toString(), o.getCode(), name(o), phoneOf(o), addressOf(o),
                items.size(), cityOf(o), sentOn(o, zone),
                o.getTrackingNumber(), AustrianPost.trackingUrl(o.getTrackingNumber()),
                o.getPostStatusKey(), staffText(o.getPostStatusKey(), o.getPostStatusLabel()), o.getPostStatusDetail(),
                o.getPostStatusPlace(), o.getPostStatusAt(), o.getPostCheckedAt(), delivered,
                delivered == null ? null : delivery(o).name().toLowerCase(Locale.ROOT),
                reason != null, reason, mail, mailAt, o.getPostNote(),
                arrivalFrom(items), arrivalTo(items), o.isPostNumberTold(),
                pickupMailed(o) ? o.getPostPickupMailedAt() : null,
                noMailReason(o, delivered, mail, now),
                petNames(items), photoUrl(items, items), o.getCreatedAt(), due(o));
    }

    /**
     * Why the customer has not been e-mailed about this parcel, when the app knows: noEmail (no address on file);
     * for a delivered parcel without the thank-you, later (it goes at a later check), undated (post.at gave the
     * delivery no time of its own) or tooOld (learnt too late to write about it). Null otherwise.
     */
    private static String noMailReason(Order o, Instant delivered, String mail, Instant now) {
        // Closed by V30 without a number: silent on purpose, nothing to explain, not even a missing address.
        if (o.isPostClosed()) return null;
        if (!hasEmail(o)) return "noEmail";
        if (delivered == null || "delivery".equals(mail) || o.isDeliveredByHand()) return null;
        if (o.getPostStatusAt() == null || !o.getPostStatusAt().equals(o.getPostDeliveredAt())) return "undated";
        if (o.getPostDeliveredAt().isBefore(now.minus(DELIVERY_MAIL_WITHIN))) return "tooOld";
        return "later";
    }

    private static String phoneOf(Order o) {
        return o.getCustomer() == null || o.getCustomer().getPhone() == null || o.getCustomer().getPhone().isBlank()
                ? null : o.getCustomer().getPhone().strip();
    }

    /** The pets' names of these ornaments, in order, each once. */
    private static List<String> petNames(List<OrderItem> items) {
        return items.stream().map(OrderItem::getPetName).filter(n -> n != null && !n.isBlank())
                .map(String::strip).distinct().toList();
    }

    /** The first reference photo of these ornaments, else of the whole parcel. */
    private static String photoUrl(List<OrderItem> items, List<OrderItem> parcel) {
        return Stream.concat(items.stream(), parcel.stream()).filter(i -> !i.getPhotos().isEmpty())
                .map(i -> ViewMapper.photoUrl(i.getPhotos().getFirst())).findFirst().orElse(null);
    }

    private static LocalDate arrivalFrom(List<OrderItem> items) {
        return items.stream().map(OrderItem::getArrivalFrom).filter(Objects::nonNull).min(Comparator.naturalOrder()).orElse(null);
    }

    private static LocalDate arrivalTo(List<OrderItem> items) {
        return items.stream().map(OrderItem::getArrivalTo).filter(Objects::nonNull).max(Comparator.naturalOrder()).orElse(null);
    }

    /** The balance still open, or null when nothing is due. */
    private static java.math.BigDecimal due(Order o) {
        java.math.BigDecimal due = o.balanceDue();
        return due.signum() > 0 ? due : null;
    }

    private String listLink() {
        String site = props.shop() == null ? null : props.shop().publicBaseUrl();
        String base = site == null ? "" : site.trim().replaceAll("/+$", "");
        return base + "/staff/deliveries?kind=post&ship=sent";
    }

    private void notifyOwner(List<Change> changes) {
        int late = tx.execute(s -> {
            LocalDate today = LocalDate.now(clock.withZone(zone()));
            return (int) orders.findPostNotHandedBefore(today).stream().filter(o -> !o.isUnconfirmedWeb()).count();
        });
        notifications.sendShipmentUpdate(changes, late, listLink(), zone());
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
