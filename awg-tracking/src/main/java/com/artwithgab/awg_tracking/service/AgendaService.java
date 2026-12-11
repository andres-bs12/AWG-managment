package com.artwithgab.awg_tracking.service;

import com.artwithgab.awg_tracking.dto.agenda.*;
import com.artwithgab.awg_tracking.dto.common.HourSpanDto;
import com.artwithgab.awg_tracking.enums.DeliveryKind;
import com.artwithgab.awg_tracking.enums.ItemKind;
import com.artwithgab.awg_tracking.enums.MarketKind;
import com.artwithgab.awg_tracking.enums.ProductionStatus;
import com.artwithgab.awg_tracking.exception.BadRequestException;
import com.artwithgab.awg_tracking.exception.ConflictException;
import com.artwithgab.awg_tracking.exception.ResourceNotFoundException;
import com.artwithgab.awg_tracking.model.MakeRoomReplay;
import com.artwithgab.awg_tracking.model.Market;
import com.artwithgab.awg_tracking.model.MarketDay;
import com.artwithgab.awg_tracking.model.Order;
import com.artwithgab.awg_tracking.model.OrderItem;
import com.artwithgab.awg_tracking.repository.MakeRoomReplayRepository;
import com.artwithgab.awg_tracking.repository.OrderItemRepository;
import com.artwithgab.awg_tracking.support.CalendarRules;
import com.artwithgab.awg_tracking.support.Hours;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.ObjectMapper;

import java.time.LocalDate;
import java.util.*;
import java.util.stream.Collectors;

/**
 * Painting agenda and deliveries. Port of the agenda part of frontend/src/api/mock/store.ts;
 * error messages are kept identical because the UI matches on some of them.
 */
@Service
@RequiredArgsConstructor
public class AgendaService {
    private final OrderItemRepository orderItemRepository;
    private final com.artwithgab.awg_tracking.repository.PaintingDayRepository paintingDayRepository;
    private final com.artwithgab.awg_tracking.config.AwgProperties props;
    private final CalendarService calendarService;
    private final ViewMapper mapper;
    private final MakeRoomReplayRepository makeRoomReplays;
    private final ObjectMapper objectMapper;
    private final ShippingService shippingService;

    static final String PAINT_NOT_AT_THIS_MARKET = "PAINT_NOT_AT_THIS_MARKET";

    /** The latest painting end the calendar takes (23:45, the last quarter of the day). */
    static final double LAST_PAINT_END = 23.75;

    /** A busy painting range on one date. */
    record Busy(String id, double start, double end) {
    }

    /** Maximum paintings a day can take: one ~60-minute block per full painting hour (10–13 → 3, 10–12 → 2). */
    static int maxPaintingsFromHours(double openHour, double closeHour) {
        return Math.max(0, (int) Math.floor((closeHour - openHour) + Hours.EPS));
    }

    /**
     * Effective painting hours on a date:
     * 1. PaintingDay override if set;
     * 2. the hours of the market Gaby paints at on that date ("paints at" on PaintingDay), if open;
     * 3. the configured primary pickup market's day on that date, if open;
     * 4. the stall that opens earliest (tie: name);
     * 5. the home painting day on that date.
     */
    static double[] effectivePaintingHours(LocalDate date, com.artwithgab.awg_tracking.model.PaintingDay rule,
                                           List<MarketDay> stallsOnDate, Optional<MarketDay> fallbackDay,
                                           UUID primaryPickupMarketId) {
        UUID paintingMarketId = rule != null && rule.getPaintingMarket() != null ? rule.getPaintingMarket().getId() : null;
        Optional<MarketDay> day = CalendarIndex.effectivePaintingStall(stallsOnDate, paintingMarketId, primaryPickupMarketId)
                .or(() -> fallbackDay);
        double open = rule != null && rule.getOpenHour() != null
                ? rule.getOpenHour()
                : day.map(d -> Hours.of(d.getOpenTime())).orElseGet(() -> Hours.of(CalendarRules.homePaintHours(date)[0]));
        double close = rule != null && rule.getCloseHour() != null
                ? rule.getCloseHour()
                : day.map(d -> Hours.of(d.getCloseTime())).orElseGet(() -> Hours.of(CalendarRules.homePaintHours(date)[1]));
        return new double[]{open, close};
    }

    /** Data for one request: calendar plus every item. */
    record Snapshot(CalendarIndex index, List<OrderItem> items, Map<LocalDate, com.artwithgab.awg_tracking.model.PaintingDay> paintingDays,
                    int defaultMaxPaintings) {

        UUID primaryPickupMarketId() {
            return index.primaryPickupMarketId();
        }

        /** Active bookings, including pending web orders. Finished sessions occupy only their recorded time. */
        int paintingsOn(LocalDate date, String ignoreId) {
            return (int) items.stream()
                    .filter(i -> i.getPaintStart() != null && i.getPaintStart().toLocalDate().equals(date))
                    .filter(i -> i.getProductionStatus() != ProductionStatus.FINISHED)
                    .filter(i -> ignoreId == null || !i.getId().toString().equals(ignoreId))
                    .count();
        }

        boolean paintingOpen(LocalDate date) {
            var rule = paintingDays.get(date);
            return rule == null || rule.isOpen();
        }

        Market paintingMarket(LocalDate date) {
            var rule = paintingDays.get(date);
            return rule == null ? null : rule.getPaintingMarket();
        }

        Optional<MarketDay> paintingMarketDay(LocalDate date) {
            Market paintsAt = paintingMarket(date);
            return index.paintingDayOn(date, paintsAt == null ? null : paintsAt.getId(), primaryPickupMarketId());
        }

        /**
         * The painting market when an ornament painted today would be picked up today at a different stall.
         * Only today counts: for a later day the ornament is painted where Gaby is and carried to the pickup
         * stall before it opens (owner, 2026-11-29).
         */
        Optional<Market> paintingMarketMismatch(LocalDate paintDate, MarketDay pickup) {
            if (pickup == null || !paintDate.equals(pickup.getDate()) || !paintDate.equals(index.today())) return Optional.empty();
            return paintingMarketDay(paintDate).map(MarketDay::getMarket)
                    .filter(market -> !market.getId().equals(pickup.getMarket().getId()));
        }

        void assertPaintingLocation(LocalDate paintDate, MarketDay pickup) {
            paintingMarketMismatch(paintDate, pickup).ifPresent(market -> {
                throw new ConflictException(paintingLocationMessage(market)).code(PAINT_NOT_AT_THIS_MARKET);
            });
        }

        /**
         * The painting market when moving {@code item}'s session to {@code date} would newly promise a pickup
         * today at another stall while painting today. A session that stays on its day keeps the pickup it was sold with: the
         * ornament is carried to that stall, wherever Gaby paints.
         */
        Optional<Market> paintingMarketMismatch(OrderItem item, LocalDate date) {
            if (item.getPaintStart() != null && date.equals(item.getPaintStart().toLocalDate())) return Optional.empty();
            return paintingMarketMismatch(date, marketPickup(item).orElse(null));
        }

        void assertPaintingLocation(OrderItem item, LocalDate date) {
            paintingMarketMismatch(item, date).ifPresent(market -> {
                throw new ConflictException(paintingLocationMessage(market)).code(PAINT_NOT_AT_THIS_MARKET);
            });
        }

        Optional<MarketDay> marketPickup(OrderItem item) {
            return item.getDeliveryKind() == DeliveryKind.MARKET ? index.pickupDay(item) : Optional.empty();
        }

        int maxPaintings(LocalDate date) {
            return maxPaintingsFromHours(paintingOpenHour(date), paintingCloseHour(date));
        }

        double paintingOpenHour(LocalDate date) {
            return effectivePaintingHours(date, paintingDays.get(date), index.marketDaysOn(date),
                    index.dayByDate(date), primaryPickupMarketId())[0];
        }

        double paintingCloseHour(LocalDate date) {
            return effectivePaintingHours(date, paintingDays.get(date), index.marketDaysOn(date),
                    index.dayByDate(date), primaryPickupMarketId())[1];
        }

        /**
         * The latest a session may end on a date. A day holds a number of ornaments, not hours (owner, 2026-12-11):
         * while it has a slot free, a session that no longer fits inside the painting hours (a name makes it longer,
         * earlier sessions left odd gaps) goes after them. Today the hours still count: the ornament has to be
         * finished while Gaby paints.
         */
        double latestPaintEnd(LocalDate date) {
            return date.isAfter(index.today()) ? LAST_PAINT_END : paintingCloseHour(date);
        }

        List<Busy> busyOn(LocalDate date, String ignoreId) {
            double elapsedUntil = paintElapsedUntil(date);
            return items.stream()
                    .filter(i -> i.getPaintStart() != null && i.getPaintStart().toLocalDate().equals(date))
                    .filter(i -> !i.getId().toString().equals(ignoreId))
                    .map(i -> {
                        double end = Hours.of(i.getPaintEnd().toLocalTime());
                        if (i.getProductionStatus() == ProductionStatus.FINISHED && !i.getOrder().isUnconfirmedWeb()) {
                            end = Math.min(end, elapsedUntil);
                        }
                        return new Busy(i.getId().toString(), Hours.of(i.getPaintStart().toLocalTime()), end);
                    })
                    .filter(b -> b.end() > b.start())
                    .sorted(Comparator.comparingDouble(Busy::start))
                    .toList();
        }

        double paintElapsedUntil(LocalDate date) {
            if (date.isBefore(index.today())) return Double.POSITIVE_INFINITY;
            if (date.isAfter(index.today())) return 0;
            // Keep the rounded quarter recorded when a session is marked Ready.
            return index.roundedQuarterHour();
        }
    }

    Snapshot snapshot() {
        Map<LocalDate, com.artwithgab.awg_tracking.model.PaintingDay> rules = new HashMap<>();
        paintingDayRepository.findAll().forEach(d -> rules.put(d.getDate(), d));
        CalendarIndex index = calendarService.snapshot().withPrimaryPickupMarket(props.shop().primaryPickupMarketId());
        return new Snapshot(index, orderItemRepository.findAllWithOrder(), rules, props.calendar().defaultMaxPaintings());
    }

    // ─── Reads ──────────────────────────────────────────────────────────────

    @Transactional(readOnly = true)
    public List<AgendaDayDto> listDays() {
        Snapshot s = snapshot();
        return s.index().days().stream().map(MarketDay::getDate).distinct().sorted()
                .map(date -> dayView(s, date)).toList();
    }

    @Transactional(readOnly = true)
    public AgendaDayDto getDay(LocalDate date) {
        return dayView(snapshot(), date);
    }

    private AgendaDayDto dayView(Snapshot s, LocalDate date) {
        CalendarIndex index = s.index();
        MarketDay day = s.paintingMarketDay(date).or(index::todayDay)
                .orElseThrow(() -> new ResourceNotFoundException("No market day on that date."));
        List<AgendaSlotDto> slots = s.items().stream()
                .filter(i -> i.getPaintStart() != null && i.getPaintStart().toLocalDate().equals(day.getDate()))
                .sorted(Comparator.comparing(OrderItem::getPaintStart))
                .map(i -> {
                    Order order = i.getOrder();
                    if (order.isUnconfirmedWeb()) {
                        return new AgendaSlotDto(mapper.block(i, index), null, null, null, true,
                                order.getCheckoutExpiresAt() == null || order.isPaymentReview() ? null : order.getCheckoutExpiresAt().toString(), null);
                    }
                    return new AgendaSlotDto(mapper.block(i, index), mapper.order(order), mapper.item(i, index),
                            mapper.customer(order.getCustomer()), false, null, firstPhotoUrl(i));
                })
                .toList();
        List<MarketDay> stalls = index.marketDaysOn(day.getDate());
        Market paintsAt = s.paintingMarket(day.getDate());
        return new AgendaDayDto(mapper.marketDay(day, index.today()), mapper.market(day.getMarket()), slots, deliveries(s, day.getDate()),
                stalls.stream().map(d -> mapper.market(d.getMarket())).toList(),
                stalls.stream().map(d -> mapper.marketDay(d, index.today())).toList(),
                paintsAt == null ? null : paintsAt.getId().toString(), paintsAt == null ? null : paintsAt.getName());
    }

    /** Staff read the delivery day on each row, for example "Wed 2 Dec". */
    private static final java.time.format.DateTimeFormatter HANDOFF_DAY = java.time.format.DateTimeFormatter.ofPattern("EEE d MMM", java.util.Locale.ENGLISH);

    private List<AgendaDeliveryDto> deliveries(Snapshot s, LocalDate date) {
        List<AgendaDeliveryDto> rows = new ArrayList<>();
        for (OrderItem item : s.items()) {
            if (!date.equals(item.getHandoffDate())) continue;
            Order order = item.getOrder();
            if (order.isUnconfirmedWeb()) continue;
            var customer = order.getCustomer();
            String title = firstNonBlank(item.getPetName(), customer.getName(), "Ornament");
            String photoUrl = firstPhotoUrl(item);
            boolean market = item.getDeliveryKind() == DeliveryKind.MARKET;
            MarketDay pickupDay = market ? s.index().pickupDay(item).orElse(null) : null;
            Market pickupMarket = pickupDay == null ? null : pickupDay.getMarket();
            Double hour = market && item.getPickUpTime() != null ? Hours.of(item.getPickUpTime()) : null;
            rows.add(new AgendaDeliveryDto(
                    customer.getName(), item.getCustomColor(), item.getCustomFinish(), item.getOrnamentSize(), ViewMapper.nz(item.getNameInOrnament()),
                    order.getId().toString(), order.getCode(), item.getId().toString(), title,
                    item.getProductionStatus(), item.isHandedOver(), item.getDeliveryKind(), hour,
                    switch (item.getDeliveryKind()) {
                        case MARKET -> pickupMarket == null ? "Market pickup" : pickupMarket.getName();
                        case DELIVERY -> "Vienna · " + HANDOFF_DAY.format(date);
                        case POST -> "Post · " + HANDOFF_DAY.format(date);
                    },
                    pickupMarket == null ? null : pickupMarket.getId().toString(),
                    pickupMarket == null ? null : pickupMarket.getName(),
                    pickupDay == null ? null : pickupDay.getId().toString(),
                    hour == null ? null : Hours.format(hour),
                    customer.getPhone(),
                    market ? null : addressLabel(order),
                    photoUrl, order.getTotal().subtract(order.getAmountPaid()).max(java.math.BigDecimal.ZERO), order.getPaymentState(), order.getSource(),
                    item.getItemKind(),
                    market || order.getDeliveryAddress() == null ? null : ViewMapper.nz(order.getDeliveryAddress().getPostalCode()),
                    item.getItemKind() == com.artwithgab.awg_tracking.enums.ItemKind.CUSTOM && (item.getPhotos().isEmpty() || (item.isWithName() && ViewMapper.nz(item.getNameInOrnament()).isBlank())),
                    order.getTotal(), order.getAmountPaid()));
        }
        rows.sort(Comparator.<AgendaDeliveryDto>comparingInt(r -> r.deliveryKind() == DeliveryKind.MARKET ? 0 : 1)
                .thenComparingDouble(r -> r.pickupHour() == null ? 99 : r.pickupHour()));
        return rows;
    }

    private static String addressLabel(Order order) {
        var a = order.getDeliveryAddress();
        if (a == null || a.getLine1() == null || a.getLine1().isBlank()) return null;
        String street = java.util.stream.Stream.of(a.getLine1(), a.getLine2()).filter(x -> x != null && !x.isBlank()).collect(Collectors.joining(", "));
        String city = java.util.stream.Stream.of(a.getPostalCode(), a.getCity()).filter(x -> x != null && !x.isBlank()).collect(Collectors.joining(" "));
        return java.util.stream.Stream.of(street, city).filter(x -> !x.isBlank()).collect(Collectors.joining(" · "));
    }

    private static String firstNonBlank(String... values) {
        for (String v : values) if (v != null && !v.isBlank()) return v;
        return "";
    }

    private static String firstPhotoUrl(OrderItem item) {
        return item.getPhotos().isEmpty() ? null : ViewMapper.photoUrl(item.getPhotos().getFirst());
    }

    // ─── Capacity ───────────────────────────────────────────────────────────

    /**
     * Ornaments still to be painted on {@code date} and picked up that same day at a stall other than
     * {@code nextMarketId}. A finished or handed-over ornament no longer depends on where Gaby paints.
     */
    static List<OrderItem> pickupsAwayFromPainting(CalendarIndex index, List<OrderItem> items, LocalDate date, UUID nextMarketId) {
        return items.stream()
                .filter(item -> item.getItemKind() == ItemKind.CUSTOM && item.getDeliveryKind() == DeliveryKind.MARKET
                        && date.equals(item.getHandoffDate()) && item.getPaintStart() != null
                        && date.equals(item.getPaintStart().toLocalDate())
                        && !item.isHandedOver() && item.getProductionStatus() != ProductionStatus.FINISHED)
                .filter(item -> index.pickupDay(item)
                        .map(pickup -> !pickup.getMarket().getId().equals(nextMarketId)).orElse(false))
                .toList();
    }

    private static String paintingLocationMessage(Market market) {
        return "Gaby is painting at " + market.getName() + " today. Pick another day.";
    }

    @Transactional(readOnly = true)
    public CapacityResultDto checkCapacity(CapacityRequest req) {
        Snapshot s = snapshot();
        var mismatch = s.paintingMarketMismatch(req.date(), s.index().byId(req.handoffMarketDayId()).orElse(null));
        if (mismatch.isPresent()) {
            return new CapacityResultDto(false, null, 0, paintingLocationMessage(mismatch.get()));
        }
        List<Busy> extra = req.extraBusy() == null ? List.of()
                : req.extraBusy().stream().map(b -> new Busy("draft", b.startHour(), b.endHour())).toList();
        MarketDay day = s.index().dayByDate(req.date()).orElse(null);
        CapacityResultDto inHours = findFreeSlot(s, req.date(), day, req.durationHours(), req.afterHour(), extra, null, req.beforeHour());
        if (inHours.ok() || day == null || !s.paintingOpen(req.date())
                || s.paintingsOn(req.date(), null) + extra.size() >= s.maxPaintings(req.date())) return inHours;
        // The day still has a slot by count: staff place the session after the painting hours rather than nowhere.
        // Only here: the web shop and Make room keep to the painting hours.
        double ceiling = Math.min(s.paintingCloseHour(req.date()), req.beforeHour() == null ? LAST_PAINT_END : req.beforeHour());
        double late = Math.min(s.latestPaintEnd(req.date()), req.beforeHour() == null ? LAST_PAINT_END : req.beforeHour());
        if (late <= ceiling + Hours.EPS) return inHours;
        double open = s.paintingOpenHour(req.date());
        List<Busy> busy = new ArrayList<>(s.busyOn(req.date(), null));
        busy.addAll(extra);
        busy.sort(Comparator.comparingDouble(Busy::start));
        return firstGap(day, busy, Math.max(open, req.afterHour() == null ? open : req.afterHour()), req.durationHours(), late);
    }

    /** Port of findFreeSlot: first gap of durationHours between afterHour and beforeHour on that date. */
    CapacityResultDto findFreeSlot(Snapshot s, LocalDate date, double duration, Double afterHour, UUID marketId,
                                   List<Busy> extraBusy, String ignoreBlockId, Double beforeHour) {
        MarketDay day = s.index().dayByDate(date, marketId).or(() -> s.index().dayByDate(date)).orElse(null);
        return findFreeSlot(s, date, day, duration, afterHour, extraBusy, ignoreBlockId, beforeHour);
    }

    static CapacityResultDto findFreeSlot(Snapshot s, LocalDate date, MarketDay day, double duration, Double afterHour,
                                          List<Busy> extraBusy, String ignoreBlockId, Double beforeHour) {
        CalendarIndex index = s.index();
        // Automatic planning respects Gaby's day switch and daily limit.
        if (!s.paintingOpen(date)) return new CapacityResultDto(false, null, 0, "Painting is closed on this day.");
        if (s.paintingsOn(date, ignoreBlockId) + extraBusy.size() >= s.maxPaintings(date)) {
            return new CapacityResultDto(false, null, 0, "Daily painting limit reached.");
        }
        if (day == null) return new CapacityResultDto(false, null, 0, "No market day on that date.");
        double open = s.paintingOpenHour(date);
        double close = s.paintingCloseHour(date);
        double floor = index.isToday(day) && afterHour == null
                ? Math.max(open, index.nowHour())
                : Math.max(open, afterHour == null ? open : afterHour);
        List<Busy> busy = new ArrayList<>(s.busyOn(day.getDate(), ignoreBlockId));
        busy.addAll(extraBusy);
        busy.sort(Comparator.comparingDouble(Busy::start));
        double ceiling = Math.min(close, beforeHour == null ? close : beforeHour);
        return firstGap(day, busy, floor, duration, ceiling);
    }

    /** The first gap of {@code duration} from {@code floor} that ends by {@code ceiling}. */
    private static CapacityResultDto firstGap(MarketDay day, List<Busy> busy, double floor, double duration, double ceiling) {
        double cursor = floor;
        for (Busy b : busy) {
            if (b.end() <= cursor) continue;
            if (b.start() - cursor >= duration - Hours.EPS) {
                CapacityResultDto placed = tryPlace(day, busy, cursor, duration, ceiling);
                if (placed != null) return placed;
            }
            cursor = Math.max(cursor, b.end());
        }
        CapacityResultDto tail = tryPlace(day, busy, cursor, duration, ceiling);
        if (tail != null) return tail;
        return new CapacityResultDto(false, null, Math.max(0, ceiling - cursor),
                "No free " + Hours.formatMinutes((int) Math.round(duration * 60)) + " slot on this day.");
    }

    private static CapacityResultDto tryPlace(MarketDay day, List<Busy> busy, double start, double duration, double ceiling) {
        double end = start + duration;
        if (end > ceiling + Hours.EPS) return null;
        if (busy.stream().anyMatch(b -> Hours.overlap(start, end, b.start(), b.end()))) return null;
        return new CapacityResultDto(true, new HourSpanDto(day.getDate().toString(), start, end), ceiling - end,
                "Suggested " + Hours.format(start) + "–" + Hours.format(end));
    }

    // ─── Move suggestion ────────────────────────────────────────────────────

    @Transactional(readOnly = true)
    public MoveSuggestionDto findMoveSuggestion(MoveSuggestionRequest req) {
        Snapshot s = snapshot();
        return findMoveSuggestion(s, req.date(), req.durationHours(), req.handoffDate(), req.beforeHour(),
                s.index().byId(req.handoffMarketDayId()).orElse(null));
    }

    /**
     * Port of findMoveSuggestion: find a not-started block on {@code date} that can move to another
     * free slot before its own handoff, freeing room for a new sale.
     */
    MoveSuggestionDto findMoveSuggestion(Snapshot s, LocalDate date, double duration, LocalDate handoffDate, Double beforeHour, MarketDay pickup) {
        if (s.paintingMarketMismatch(date, pickup).isPresent()) return null;
        CalendarIndex index = s.index();
        Optional<MarketDay> target = index.dayByDate(date);
        LocalDate todayDate = index.todayDay().map(MarketDay::getDate).orElse(index.today());
        if (target.isEmpty() || date.isAfter(handoffDate) || date.isBefore(todayDate) || duration <= 0) return null;
        if (!s.paintingOpen(date) || s.paintingsOn(date, null) > s.maxPaintings(date)) return null;
        MarketDay targetDay = target.get();

        List<OrderItem> onDay = s.items().stream()
                .filter(i -> i.getPaintStart() != null && i.getPaintStart().toLocalDate().equals(targetDay.getDate()))
                .sorted(Comparator.comparing(OrderItem::getPaintStart))
                .toList();
        for (OrderItem item : onDay) {
            double start = Hours.of(item.getPaintStart().toLocalTime());
            double end = Hours.of(item.getPaintEnd().toLocalTime());
            double blockDuration = end - start;
            if (blockDuration + Hours.EPS < duration) continue;
            if (start < s.paintingOpenHour(date) - Hours.EPS || start + duration > s.paintingCloseHour(date) + Hours.EPS) continue;
            if (beforeHour != null && start + duration > beforeHour + Hours.EPS) continue;
            if (item.getProductionStatus() != ProductionStatus.NOT_STARTED || item.getOrder().isUnconfirmedWeb()) continue;
            if (index.isToday(targetDay) && start < index.nowHour()) continue;
            LocalDate handoff = item.getHandoffDate();

            for (LocalDate alt : CalendarRules.paintDatesToTry(handoff, todayDate)) {
                if (s.paintingMarketMismatch(item, alt).isPresent()) continue;
                HourSpanDto freed = new HourSpanDto(targetDay.getDate().toString(), start, start + duration);
                boolean sameDay = alt.equals(targetDay.getDate());
                CapacityResultDto alternative = findFreeSlot(s, alt, blockDuration, null, null,
                        sameDay ? List.of(new Busy("freed", freed.startHour(), freed.endHour())) : List.of(),
                        sameDay ? item.getId().toString() : null, null);
                if (!alternative.ok() || alternative.slot() == null) continue;
                if (alt.equals(handoff) && (item.getDeliveryKind() != DeliveryKind.MARKET || item.getPickUpTime() == null
                        || alternative.slot().endHour() > Hours.of(item.getPickUpTime()) + Hours.EPS)) continue;
                String title = item.getPetName() == null || item.getPetName().isBlank() ? "Walk-in order" : item.getPetName();
                return new MoveSuggestionDto(item.getId().toString(), item.getOrder().getCode(), title,
                        new HourSpanDto(targetDay.getDate().toString(), start, end), alternative.slot(), freed);
            }
        }
        return null;
    }

    // ─── Sessions for the chat connector ────────────────────────────────────

    /** One ornament with its paint session (if any) and its handoff, without customer data. */
    public record SessionView(UUID itemId, UUID orderId, String orderCode, ItemKind kind,
                              com.artwithgab.awg_tracking.enums.OrnamentSize size,
                              com.artwithgab.awg_tracking.enums.CustomColor color,
                              com.artwithgab.awg_tracking.enums.CustomFinish finish,
                              ProductionStatus productionStatus, boolean handedOver, boolean formComplete,
                              LocalDate paintDate, Double startHour, Double endHour,
                              DeliveryKind deliveryKind, LocalDate handoffDate, Double pickupHour, String marketName,
                              LocalDate arrivalFrom, LocalDate arrivalTo) {
    }

    /** Every ornament of one order, as the Agenda sees it. */
    @Transactional(readOnly = true)
    public List<SessionView> sessionsOfOrder(UUID orderId) {
        Snapshot s = snapshot();
        return s.items().stream().filter(i -> i.getOrder().getId().equals(orderId))
                .sorted(Comparator.comparing((OrderItem i) -> i.getPaintStart() == null ? java.time.LocalDateTime.MAX : i.getPaintStart())
                        .thenComparing(i -> i.getId().toString()))
                .map(i -> sessionView(s.index(), i)).toList();
    }

    /**
     * Sessions whose time is over while the ornament is still not painted, oldest first: a paint date before
     * today, or today with the session not started and its end already passed. Same items as the staff
     * Agenda lists (no cancelled orders, no unconfirmed web checkouts, no finished or handed-over ornaments).
     */
    @Transactional(readOnly = true)
    public List<SessionView> lateSessions() {
        Snapshot s = snapshot();
        CalendarIndex index = s.index();
        return s.items().stream()
                .filter(i -> i.getPaintStart() != null && i.getPaintEnd() != null)
                .filter(i -> !i.getOrder().isUnconfirmedWeb() && !i.isHandedOver()
                        && i.getProductionStatus() != ProductionStatus.FINISHED)
                .filter(i -> sessionLate(index, i))
                .sorted(Comparator.comparing(OrderItem::getPaintStart).thenComparing(i -> i.getId().toString()))
                .map(i -> sessionView(index, i)).toList();
    }

    /** Its time is over and it is not painted: a paint date before today, or today, never started, with its end passed. */
    private static boolean sessionLate(CalendarIndex index, OrderItem i) {
        if (i.getPaintStart() == null || i.getPaintEnd() == null) return false;
        LocalDate date = i.getPaintStart().toLocalDate();
        if (date.isBefore(index.today())) return true;
        return date.equals(index.today()) && i.getProductionStatus() == ProductionStatus.NOT_STARTED
                && Hours.of(i.getPaintEnd().toLocalTime()) <= index.nowHour() + Hours.EPS;
    }

    /**
     * Everything that still has to be painted, on any day: ornaments that are not finished and not handed over,
     * of orders that are neither cancelled nor an unconfirmed web checkout. It does not depend on the calendar,
     * so an ornament whose session sits on a day without a market day, or that has no session at all, is still
     * listed. Without a session first (no Agenda day shows it), then by session, oldest first.
     */
    @Transactional(readOnly = true)
    public LeftToPaintDto leftToPaint() {
        Snapshot s = snapshot();
        CalendarIndex index = s.index();
        List<LeftToPaintRowDto> rows = s.items().stream()
                .filter(i -> !i.getOrder().isUnconfirmedWeb() && !i.isHandedOver()
                        && i.getProductionStatus() != ProductionStatus.FINISHED)
                .filter(i -> i.getItemKind() == ItemKind.CUSTOM || i.getPaintStart() != null)
                .sorted(Comparator.comparing((OrderItem i) -> i.getPaintStart() == null ? java.time.LocalDateTime.MIN : i.getPaintStart())
                        .thenComparing(i -> i.getId().toString()))
                .map(i -> {
                    Order order = i.getOrder();
                    boolean market = i.getDeliveryKind() == DeliveryKind.MARKET;
                    boolean session = i.getPaintStart() != null && i.getPaintEnd() != null;
                    return new LeftToPaintRowDto(i.getId().toString(), order.getId().toString(), order.getCode(),
                            ViewMapper.nz(order.getCustomer().getName()), ViewMapper.nz(i.getPetName()),
                            i.getCustomColor(), i.getCustomFinish(), i.getOrnamentSize(), ViewMapper.nz(i.getNameInOrnament()),
                            i.getProductionStatus(),
                            i.getItemKind() == ItemKind.CUSTOM && (i.getPhotos().isEmpty() || (i.isWithName() && ViewMapper.nz(i.getNameInOrnament()).isBlank())),
                            firstPhotoUrl(i),
                            session ? i.getPaintStart().toLocalDate().toString() : null,
                            session ? Hours.of(i.getPaintStart().toLocalTime()) : null,
                            session ? Hours.of(i.getPaintEnd().toLocalTime()) : null,
                            sessionLate(index, i),
                            i.getDeliveryKind(), i.getHandoffDate() == null ? null : i.getHandoffDate().toString(),
                            market && i.getPickUpTime() != null ? Hours.of(i.getPickUpTime()) : null,
                            market ? index.pickupDay(i).map(d -> d.getMarket().getName()).orElse(null) : null,
                            order.getPaymentState(),
                            market ? index.pickupDay(i).map(d -> d.getId().toString()).orElse(null) : null);
                }).toList();
        return new LeftToPaintDto(index.today().toString(), rows, shippingService.postCutoff(index.today()));
    }

    private static SessionView sessionView(CalendarIndex index, OrderItem i) {
        boolean market = i.getDeliveryKind() == DeliveryKind.MARKET;
        String marketName = market ? index.pickupDay(i).map(d -> d.getMarket().getName()).orElse(null) : null;
        boolean formComplete = i.getItemKind() != ItemKind.CUSTOM
                || (!i.getPhotos().isEmpty() && !(i.isWithName() && ViewMapper.nz(i.getNameInOrnament()).isBlank()));
        return new SessionView(i.getId(), i.getOrder().getId(), i.getOrder().getCode(), i.getItemKind(), i.getOrnamentSize(),
                i.getCustomColor(), i.getCustomFinish(), i.getProductionStatus(), i.isHandedOver(), formComplete,
                i.getPaintStart() == null ? null : i.getPaintStart().toLocalDate(),
                i.getPaintStart() == null ? null : Hours.of(i.getPaintStart().toLocalTime()),
                i.getPaintEnd() == null ? null : Hours.of(i.getPaintEnd().toLocalTime()),
                i.getDeliveryKind(), i.getHandoffDate(),
                market && i.getPickUpTime() != null ? Hours.of(i.getPickUpTime()) : null, marketName,
                i.getArrivalFrom(), i.getArrivalTo());
    }

    // ─── Move block ─────────────────────────────────────────────────────────

    @Transactional
    public void moveBlock(UUID blockId, LocalDate date, double startHour) {
        moveBlock(blockId, date, startHour, null);
    }

    /**
     * Staff place a session by hand: another day, another start, or another length ({@code endHour}).
     * A session that is being painted keeps its day and start; only its end may change. One that was started
     * on an earlier day and never finished is re-planned like a session that never started.
     */
    @Transactional
    public void moveBlock(UUID blockId, LocalDate date, double startHour, Double endHour) {
        calendarService.lockSchedule();
        Snapshot s = snapshot();
        OrderItem item = s.items().stream().filter(i -> i.getId().equals(blockId)).findFirst()
                .orElseThrow(() -> new ResourceNotFoundException("Block not found"));
        if (item.getPaintStart() == null) throw new BadRequestException("This session is not linked to an order");
        double currentStart = Hours.of(item.getPaintStart().toLocalTime());
        double currentEnd = Hours.of(item.getPaintEnd().toLocalTime());
        if (!Double.isFinite(startHour) || (endHour != null && !Double.isFinite(endHour))) {
            throw new BadRequestException("Choose a paint time.").code("VALIDATION").field("startHour");
        }
        // The session keeps its start (also one that is not on a quarter hour) when only its end changes.
        boolean keepsStart = date.equals(item.getPaintStart().toLocalDate()) && Math.abs(Hours.snap(startHour) - currentStart) < Hours.EPS;
        ProductionStatus status = item.getProductionStatus();
        boolean leftBehind = status == ProductionStatus.IN_PROGRESS && item.getPaintStart().toLocalDate().isBefore(s.index().today());
        if (status == ProductionStatus.FINISHED || (status != ProductionStatus.NOT_STARTED && !keepsStart && !leftBehind)) {
            throw new ConflictException("Only not started sessions can be moved");
        }
        s.assertPaintingLocation(item, date);
        double duration = endHour == null ? currentEnd - currentStart : Hours.snap(endHour) - (keepsStart ? currentStart : Hours.snap(startHour));
        if (duration < 0.25 - Hours.EPS) {
            throw new BadRequestException("A paint session lasts at least 15 minutes.").code("VALIDATION").field("endHour");
        }
        CalendarIndex index = s.index();
        MarketDay day = index.dayByDate(date).orElseThrow(() -> new BadRequestException("No market day"));
        if (!s.paintingOpen(date)) throw new ConflictException("Painting is closed on this day.");
        if (s.paintingsOn(date, blockId.toString()) >= s.maxPaintings(date)) {
            throw new ConflictException("Daily painting limit reached.");
        }
        double start = keepsStart ? currentStart : Hours.snap(startHour);
        double end = start + duration;
        // A session already under way may have started before the painting hours of today were changed.
        if ((!keepsStart && start < s.paintingOpenHour(date) - Hours.EPS) || end > s.latestPaintEnd(date) + Hours.EPS) {
            throw new BadRequestException("Outside painting hours");
        }
        if (s.busyOn(date, blockId.toString()).stream().anyMatch(b -> Hours.overlap(start, end, b.start(), b.end()))) {
            throw new ConflictException("That time overlaps another block");
        }
        if (!keepsStart && (date.isBefore(index.today()) || (index.isToday(day) && start < index.nowHour()))) {
            throw new BadRequestException("That time has already passed");
        }
        assertBeforeHandoff(item.getDeliveryKind(), item.getHandoffDate(),
                item.getPickUpTime() == null ? null : Hours.of(item.getPickUpTime()), date, end, true);
        item.setPaintStart(date.atTime(Hours.toTime(start)));
        item.setPaintEnd(date.atTime(Hours.toTime(end)));
    }

    /** Moves one session to the next free time that keeps its handoff; a preview only answers where it would go. */
    @Transactional
    public MakeRoomResultDto makeRoom(UUID itemId, boolean preview) {
        // A preview only reads: it must not queue behind sales for the schedule lock.
        if (!preview) calendarService.lockSchedule();
        Snapshot s = snapshot();
        OrderItem item = s.items().stream().filter(i -> i.getId().equals(itemId)).findFirst()
                .orElseThrow(() -> new ResourceNotFoundException("Block not found"));
        if (!MakeRoomPlanner.isMovable(item)) {
            throw new ConflictException("This painting session cannot be moved.").code("SESSION_NOT_MOVABLE");
        }

        MakeRoomResultDto.Move move = new MakeRoomPlanner(s).moveOne(item)
                .orElseThrow(() -> new ConflictException("No free painting slot keeps the promised handoff.")
                        .code("NO_SLOT_KEEPS_PROMISE"));
        // The same refusal for the preview and for the move, so staff never confirm a plan that then fails.
        if (preview) s.assertPaintingLocation(item, LocalDate.parse(move.to().date()));
        else applyMove(s, item, move.to());
        return new MakeRoomResultDto(null, List.of(move));
    }

    @Transactional
    public MakeRoomResultDto makeRoom(MakeRoomRequest request, String key) {
        calendarService.lockSchedule();
        String requestHash = sha256(objectMapper.writeValueAsString(request));
        var replay = makeRoomReplays.findById(key);
        if (replay.isPresent()) {
            if (!replay.get().getRequestHash().equals(requestHash)) {
                throw new com.artwithgab.awg_tracking.exception.ConflictException(
                        "This request key was already used for another request.").code("IDEMPOTENCY_KEY_REUSED");
            }
            return objectMapper.readValue(replay.get().getResponseBody(), MakeRoomResultDto.class);
        }

        Snapshot s = snapshot();
        MarketDay requestedStall = s.index().byId(request.marketDayId())
                .filter(day -> day.getMarket().getKind() == MarketKind.MARKET)
                .orElse(null);
        s.assertPaintingLocation(request.date(), requestedStall);
        MakeRoomResultDto result = new MakeRoomPlanner(s).makeRoom(request);
        for (var move : result.moved()) {
            OrderItem item = s.items().stream().filter(i -> i.getId().toString().equals(move.itemId()))
                    .findFirst().orElseThrow();
            applyMove(s, item, move.to());
        }
        makeRoomReplays.save(new MakeRoomReplay(key, requestHash, objectMapper.writeValueAsString(result)));
        return result;
    }

    private static String sha256(String text) {
        try {
            return java.util.HexFormat.of().formatHex(java.security.MessageDigest.getInstance("SHA-256")
                    .digest(text.getBytes(java.nio.charset.StandardCharsets.UTF_8)));
        } catch (java.security.NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }

    private static void applyMove(Snapshot snapshot, OrderItem item, HourSpanDto slot) {
        LocalDate date = LocalDate.parse(slot.date());
        snapshot.assertPaintingLocation(item, date);
        item.setPaintStart(date.atTime(Hours.toTime(slot.startHour())));
        item.setPaintEnd(date.atTime(Hours.toTime(slot.endHour())));
    }

    /**
     * Painting for Post and legacy Vienna orders must finish before the handoff day; a same-day market
     * pickup only needs painting to end by the pickup hour.
     */
    static void assertBeforeHandoff(DeliveryKind kind, LocalDate handoff, Double pickupHour, LocalDate paintDate, double paintEnd, boolean moving) {
        if (paintDate.isAfter(handoff)) {
            throw new BadRequestException(moving ? "Painting must stay before pickup" : "Choose a paint time before pickup, within working hours.");
        }
        // Gaby may paint a Post ornament on the day the parcel leaves; the automatic plan still finishes a day earlier.
        if (kind != DeliveryKind.MARKET && paintDate.equals(handoff) && !(moving && kind == DeliveryKind.POST)) {
            throw new BadRequestException(kind == DeliveryKind.POST
                    ? "Post orders must be painted before collection day"
                    : "Vienna orders must be painted before the handoff day");
        }
        // A session may end exactly at the pickup hour (owner, 2026-11-29: no handling gap).
        if (kind == DeliveryKind.MARKET && paintDate.equals(handoff) && pickupHour != null
                && paintEnd > pickupHour + Hours.EPS) {
            throw new BadRequestException(moving
                    ? "This session must finish by pickup at " + Hours.format(pickupHour)
                    : "Choose a paint time before pickup, within working hours.");
        }
    }
}
