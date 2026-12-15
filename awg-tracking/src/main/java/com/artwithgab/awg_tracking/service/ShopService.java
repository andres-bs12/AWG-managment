package com.artwithgab.awg_tracking.service;

import com.artwithgab.awg_tracking.config.AwgProperties;
import com.artwithgab.awg_tracking.dto.common.HourSpanDto;
import com.artwithgab.awg_tracking.dto.form.FormPhotoRef;
import com.artwithgab.awg_tracking.dto.shop.*;
import com.artwithgab.awg_tracking.enums.*;
import com.artwithgab.awg_tracking.exception.BadRequestException;
import com.artwithgab.awg_tracking.exception.ConflictException;
import com.artwithgab.awg_tracking.model.*;
import com.artwithgab.awg_tracking.payment.StripeClient;
import com.artwithgab.awg_tracking.repository.CustomerRepository;
import com.artwithgab.awg_tracking.repository.OrderRepository;
import com.artwithgab.awg_tracking.support.AustrianPost;
import com.artwithgab.awg_tracking.support.Hours;
import com.artwithgab.awg_tracking.support.PostShipping;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.multipart.MultipartFile;
import tools.jackson.databind.JsonNode;

import java.math.BigDecimal;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.format.TextStyle;
import java.util.*;

/**
 * Public web shop: Austrian Post shipping and market pickup, paid online with Stripe Checkout.
 *
 * Flow: the customer picks ornaments → we offer only delivery days for which every custom ornament
 * can still be painted before that day → checkout reserves the painting slots and stock and creates
 * a PENDING order → Stripe webhook confirms it (paid, card) and it shows up in the agenda and the
 * delivery list like any other order → if the checkout expires, the order is deleted and slots/stock
 * are released.
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class ShopService {
    /** Pickup arrival times are offered every 30 minutes. */
    static final int PICKUP_STEP_MINUTES = 30;
    @org.springframework.beans.factory.annotation.Value("${spring.mail.host:}") private String mailHost;

    private static final double CUSTOM_HOURS = 1.0;
    private static final double CUSTOM_WITH_NAME_HOURS = 1.25;
    public static final int MAX_ITEMS = 10;

    private final AwgProperties props;
    private final AgendaService agendaService;
    private final CalendarService calendarService;
    private final PricingService pricingService;
    private final ShippingService shippingService;
    private final InventoryService inventoryService;
    private final OrderCodeGenerator codeGenerator;
    private final OrderRepository orderRepository;
    private final org.springframework.context.ApplicationEventPublisher events;
    private final CustomerRepository customerRepository;
    private final com.artwithgab.awg_tracking.repository.InventoryRepository inventoryRepository;
    private final PhotoStorageService photoStorage;
    private final StripeClient stripe;
    private final OrderService orderService;
    private final com.artwithgab.awg_tracking.repository.WaitlistRepository waitlistRepository;
    private final Clock clock;
    private final BuyMetricsService buyMetrics;
    private final WaitlistQuota waitlistQuota;

    public boolean isOpen() {
        return props.shop().enabled() && stripe.isConfigured();
    }

    @Transactional(readOnly = true)
    public ShopConfigDto config() {
        var p = pricingService.current();
        List<ShopColorOptionDto> colors = inventoryRepository.findByItemKind(ItemKind.CUSTOM).stream()
                .filter(inv -> inv.getCustomColor() != null && inv.getCustomColor().isOffered() && inv.getCustomFinish() != null && inv.getOrnamentSize() != null)
                .sorted(Comparator.comparing((Inventory inv) -> inv.getOrnamentSize().ordinal())
                        .thenComparing(inv -> inv.getCustomColor().ordinal())
                        .thenComparing(inv -> inv.getCustomFinish().ordinal()))
                .map(inv -> new ShopColorOptionDto(inv.getCustomColor(), inv.getCustomFinish(), inv.getOrnamentSize(), inv.getQuantity() > 0))
                .toList();
        LocalDate end = seasonEnd();
        LocalDate from = props.shop().deliveriesFrom();
        // Pre-orders take over on their own: when not even one ornament can be sent or picked up this season.
        LocalDate preorder = p.preorderFrom();
        LocalDate today = LocalDate.now(clock.withZone(java.time.ZoneId.of(props.zone())));
        String shipsFrom = null;
        // A closed shop takes no pre-orders either: only the forced state is reported.
        if (preorder != null && !isOpen() && !p.preorderForced()) preorder = null;
        if (preorder != null && isOpen()) {
            // One snapshot answers both questions, with the plan the quote uses: the season's room and the month.
            AgendaService.Snapshot snapshot = agendaService.snapshot();
            if (seasonHasRoom(snapshot, p)) preorder = null;
            // The month only (as its first day): the shop names no day.
            else shipsFrom = planShipping(snapshot, durations(ONE_ORNAMENT), shippingService.preorderCalendar(p), preorder)
                    .map(plan -> plan.window().collectionDate().withDayOfMonth(1).toString()).orElse(null);
        }
        // With pre-orders the shop stays open after the season.
        boolean seasonOver = p.preorderFrom() == null && today.isAfter(end);
        return new ShopConfigDto(isOpen(), p.customPrice(), p.customMediumPrice(), p.finishedPrice(), p.nameExtra(), p.backNameMax(), p.shippingFee(), MAX_ITEMS, colors,
                end.toString(), seasonOver,
                from == null ? null : from.toString(), props.shop().deliveryWindowStart().toString(),
                props.shop().deliveryWindowEnd().toString(), mailConfigured(),
                preorder == null ? null : preorder.toString(), shipsFrom);
    }

    /** The thank-you page may only promise an e-mail the server will actually send. */
    private boolean mailConfigured() {
        return mailHost != null && !mailHost.isBlank() && props.mail().from() != null && !props.mail().from().isBlank();
    }

    private LocalDate seasonEnd() {
        LocalDate end = props.shop().seasonEnd();
        return end == null ? LocalDate.of(2026, 12, 24) : end;
    }

    /**
     * The customer came back from Stripe without paying: close the Stripe page and free the slots
     * and stock now instead of after the expiry. Needs the order's form token (kept by the buyer's
     * browser). No-op when the order is already paid, under review or gone.
     */
    @Transactional
    /** Releases an unpaid checkout the customer left at Stripe; returns its source so the retry keeps it, or null. */
    public com.artwithgab.awg_tracking.dto.common.AttributionDto abandon(String code, String formToken) {
        if (formToken == null || formToken.isBlank()) return null;
        String normalizedCode = code == null ? "" : code.trim();
        String expected = orderRepository.findFormTokenByCode(normalizedCode).orElse("");
        if (expected.isEmpty() || !java.security.MessageDigest.isEqual(
                expected.getBytes(java.nio.charset.StandardCharsets.UTF_8),
                formToken.getBytes(java.nio.charset.StandardCharsets.UTF_8))) return null;
        calendarService.lockSchedule();
        Optional<Order> found = orderRepository.findByCodeIgnoreCase(normalizedCode);
        if (found.isEmpty()) return null;
        Order order = found.get();
        if (!TrackingService.ownsOrder(order, formToken)) return null;
        var attribution = ViewMapper.attribution(order);
        if (order.isCancelled() || !order.isAwaitingPayment()) return attribution;
        // Paid meanwhile: keep it; the webhook (or the cleanup job) confirms it.
        if (order.getStripeSessionId() != null && stripe.expireOrReconcile(order.getStripeSessionId()).equals("complete")) return attribution;
        release(order);
        return attribution;
    }

    /**
     * Double opt-in: stores the e-mail unconfirmed and sends the confirmation link. A repeat sign-up
     * of an unconfirmed address sends the link again; a confirmed one changes nothing. The response
     * is the same in every case, so it does not reveal who is on the list.
     */
    @Transactional
    public void joinWaitlist(String email, String locale, String clientIp) {
        waitlistQuota.requireAvailable(clientIp);
        String normalized = email.trim().toLowerCase(Locale.ROOT);
        String lang = "en".equals(locale) ? "en" : "de";
        var existing = waitlistRepository.findByEmail(normalized);
        if (existing.isPresent()) {
            var entry = existing.get();
            Instant now = clock.instant();
            // Cooldown per address, so repeated sign-ups cannot flood someone's inbox.
            if (entry.getConfirmedAt() == null && (entry.getLastSentAt() == null || entry.getLastSentAt().isBefore(now.minusSeconds(3600)))) {
                waitlistQuota.acquire(clientIp);
                entry.setLastSentAt(now);
                events.publishEvent(new WaitlistConfirmation(entry.getEmail(), lang, entry.getToken()));
            }
            return;
        }
        waitlistQuota.acquire(clientIp);
        var entry = new com.artwithgab.awg_tracking.model.WaitlistEntry();
        entry.setEmail(normalized);
        entry.setLocale(lang);
        entry.setCreatedAt(clock.instant());
        entry.setToken(codeGenerator.generateFormToken());
        entry.setLastSentAt(entry.getCreatedAt());
        try {
            waitlistRepository.saveAndFlush(entry);
        } catch (org.springframework.dao.DataIntegrityViolationException duplicate) {
            // Same e-mail sent twice at once: the other request sends the link.
            return;
        }
        events.publishEvent(new WaitlistConfirmation(normalized, lang, entry.getToken()));
    }

    /** Link from the confirmation e-mail. Unknown or deleted tokens → 404 so the page can say so. */
    @Transactional
    public void confirmWaitlist(String token) {
        var entry = waitlistRepository.findByToken(token == null ? "" : token.trim())
                .orElseThrow(() -> new com.artwithgab.awg_tracking.exception.ResourceNotFoundException("This link is no longer valid.")
                        .code("NOT_FOUND"));
        if (entry.getConfirmedAt() == null) entry.setConfirmedAt(clock.instant());
    }

    /** Link in every waitlist e-mail: deletes the address. Always succeeds (no hint whether it existed). */
    @Transactional
    public void leaveWaitlist(String token) {
        waitlistRepository.findByToken(token == null ? "" : token.trim()).ifPresent(waitlistRepository::delete);
    }

    /** Online orders are custom pet ornaments only. */
    private static void requireCustomOnly(List<? extends Object> items) {
        for (Object o : items) {
            ItemKind kind = o instanceof ShopItemShape sh ? sh.kind() : ((ShopItemRequest) o).kind();
            if (kind != ItemKind.CUSTOM) throw new BadRequestException("Only custom pet ornaments can be ordered online.");
        }
    }

    private record ShippingPlan(PostShipping.Window window, List<HourSpanDto> slots, boolean preorder) {}

    @Transactional(readOnly = true)
    public ShippingWindowDto shippingQuote(List<ShopItemShape> items) {
        requireCustomOnly(items);
        var plan = planPost(agendaService.snapshot(), durations(items), pricingService.current());
        return ShippingWindowDto.from(plan.map(ShippingPlan::window), plan.map(ShippingPlan::preorder).orElse(false));
    }

    /**
     * A Post parcel this season when it still fits; otherwise, when staff set a pre-order day, a pre-order painted
     * from that day on. Every caller plans through here, so the quote and the checkout agree.
     */
    private Optional<ShippingPlan> planPost(AgendaService.Snapshot snapshot, List<Double> durations, com.artwithgab.awg_tracking.dto.pricing.PricesDto prices) {
        // The same end of the season as seasonHasRoom, so the pages and the plan never disagree.
        Optional<ShippingPlan> season = prices.preorderForced() || snapshot.index().today().isAfter(seasonEnd()) ? Optional.empty()
                : planShipping(snapshot, durations, shippingService.calendar(prices), null);
        if (season.isPresent() || prices.preorderFrom() == null) return season;
        // Pre-orders start for everyone at once (config tells the pages): a cart too big for the season's last
        // free hour is not a pre-order while one ornament still fits.
        if (seasonHasRoom(snapshot, prices)) return Optional.empty();
        return planShipping(snapshot, durations, shippingService.preorderCalendar(prices), prices.preorderFrom());
    }

    private static final List<ShopItemShape> ONE_ORNAMENT = List.of(new ShopItemShape(ItemKind.CUSTOM, false));

    /** The season can still take one ornament, by Post or at a stall: until then there are no pre-orders. */
    private boolean seasonHasRoom(AgendaService.Snapshot snapshot, com.artwithgab.awg_tracking.dto.pricing.PricesDto prices) {
        if (prices.preorderForced() || snapshot.index().today().isAfter(seasonEnd())) return false;
        return planShipping(snapshot, durations(ONE_ORNAMENT), shippingService.calendar(prices), null).isPresent()
                || !pickupDays(ONE_ORNAMENT, snapshot).isEmpty();
    }

    /** preorderFrom: a pre-order, with nothing painted before this day (null for a parcel of the season). */
    private Optional<ShippingPlan> planShipping(AgendaService.Snapshot snapshot, List<Double> durations, PostShipping shipping, LocalDate preorderFrom) {
        LocalDate today = snapshot.index().today();
        // A pre-order that starts later than today is planned the same number of days from its start.
        LocalDate last = (preorderFrom != null && preorderFrom.isAfter(today) ? preorderFrom : today).plusDays(props.shop().maxDaysAhead());
        LocalDate readyOn = today.plusDays(Math.max(1, props.shop().leadDays()) - 1L);
        LocalDate paintFrom = props.post().paintFrom();
        if (preorderFrom != null && (paintFrom == null || paintFrom.isBefore(preorderFrom))) paintFrom = preorderFrom;
        // Painting starts on paintFrom at the earliest, so the parcel is ready that day at the soonest.
        if (paintFrom != null && readyOn.isBefore(paintFrom)) readyOn = paintFrom;
        // The ornaments go in the earliest free slots whatever the collection, so they are planned once: the
        // parcel leaves with the first collection after the last of those sessions.
        List<HourSpanDto> slots = plan(snapshot, last, durations, paintFrom);
        if (slots == null) return Optional.empty();
        LocalDate painted = lastPaintDate(slots).orElse(null);
        for (var candidate = shipping.windowAfter(readyOn); candidate.isPresent();
             candidate = shipping.windowAfter(candidate.get().collectionDate())) {
            var window = candidate.get();
            if (window.collectionDate().isAfter(last)) break;
            if (painted == null || window.collectionDate().isAfter(painted)) return Optional.of(new ShippingPlan(window, slots, preorderFrom != null));
        }
        return Optional.empty();
    }

    /**
     * Stall days on or after the first web handoff day, with time to paint every
     * ornament before pickup.
     */
    public List<PickupDayDto> pickupDays(List<ShopItemShape> items) {
        return pickupDays(items, agendaService.snapshot());
    }

    private List<PickupDayDto> pickupDays(List<ShopItemShape> items, AgendaService.Snapshot s) {
        requireCustomOnly(items);
        // Staff started the pre-orders: the season's stall days are no longer offered online.
        if (pricingService.current().preorderForced()) return List.of();
        List<Double> durations = durations(items);
        LocalDate today = s.index().today();
        LocalDate first = firstWebPickupDay(today);
        LocalDate last = today.plusDays(props.shop().maxDaysAhead());
        if (last.isAfter(seasonEnd())) last = seasonEnd();
        List<PickupDayDto> out = new ArrayList<>();
        // The ornaments go in the earliest free slots whatever the pickup day (owner, 2026-12-11), so one plan
        // answers every day: checkout plans the same slots, and they fit before a day exactly when the last of
        // them is painted before it.
        List<HourSpanDto> slots = plan(s, last, durations);
        if (slots == null) return out;
        LocalDate painted = lastPaintDate(slots).orElse(today);
        for (LocalDate d = first; !d.isAfter(last); d = d.plusDays(1)) {
            // Painting is always on an earlier day, so every stall open that day can hand it over
            // (owner, 2026-11-27: Gaby paints at FRANCIS and the piece is taken to Baden).
            if (!d.isAfter(painted)) continue;
            List<MarketDay> stalls = webPickupStalls(s.index(), d).stream().filter(ShopService::hasPickupWindow)
                    .sorted(Comparator.comparing((MarketDay day) -> day.getMarket().getName())).toList();
            for (MarketDay day : stalls) {
                out.add(new PickupDayDto(d.toString(), day.getId().toString(), d.getDayOfWeek().getDisplayName(TextStyle.FULL, Locale.ENGLISH).toLowerCase(Locale.ROOT),
                        day.getMarket().getName(), day.getMarket().getStall(), day.getOpenTime().toString(), day.getCloseTime().toString()));
            }
        }
        return out;
    }

    private LocalDate firstWebPickupDay(LocalDate today) {
        LocalDate first = today.plusDays(Math.max(1, props.shop().leadDays()));
        LocalDate from = props.shop().deliveriesFrom();
        return from != null && from.isAfter(first) ? from : first;
    }

    /**
     * Stalls that take web pickups on a date. With two stalls open the customer picks one (each is
     * listed with its own market day id); a configured primary market limits it to that market.
     */
    private List<MarketDay> webPickupStalls(CalendarIndex index, LocalDate date) {
        List<MarketDay> stalls = index.marketDaysOn(date);
        var primary = props.shop().primaryPickupMarketId();
        if (stalls.size() <= 1 || primary == null) return stalls;
        return stalls.stream().filter(day -> day.getMarket().getId().equals(primary)).toList();
    }

    /** The stall chosen at checkout: by its market day id, or the only stall when the client sent none. */
    private Optional<MarketDay> webPickupDay(CalendarIndex index, LocalDate date, UUID marketDayId) {
        List<MarketDay> stalls = webPickupStalls(index, date);
        if (marketDayId == null) return stalls.size() == 1 && index.marketDaysOn(date).size() == 1 ? stalls.stream().findFirst() : Optional.empty();
        return stalls.stream().filter(day -> day.getId().equals(marketDayId)).findFirst();
    }

    private static boolean hasPickupWindow(MarketDay day) {
        if (day.getOpenTime() == null || day.getCloseTime() == null) return false;
        int step = PICKUP_STEP_MINUTES * 60;
        int firstArrival = Math.ceilDiv(day.getOpenTime().toSecondOfDay(), step) * step;
        return firstArrival + step <= day.getCloseTime().toSecondOfDay();
    }

    /** Arrival times are on the half hour, from opening until 30 minutes before closing. */
    static boolean isPickupTimeAllowed(MarketDay day, LocalTime time) {
        return time != null && hasPickupWindow(day) && time.getSecond() == 0 && time.getNano() == 0
                && time.getMinute() % PICKUP_STEP_MINUTES == 0
                && !time.isBefore(day.getOpenTime())
                && !time.isAfter(day.getCloseTime().minusMinutes(PICKUP_STEP_MINUTES));
    }

    /**
     * Finds a painting slot for every custom ornament: the earliest free one, not before tomorrow and on a day
     * strictly before the handoff day (owner, 2026-12-11: «lo ponemos en el más temprano y lo calculamos desde
     * ahí»). Inside the painting hours only: the placement after them is for staff. Returns null when they do
     * not all fit.
     */
    List<HourSpanDto> plan(AgendaService.Snapshot s, LocalDate delivery, List<Double> durations) {
        return plan(s, delivery, durations, null);
    }

    /** Same as {@link #plan(AgendaService.Snapshot, LocalDate, List)}, never painting before paintFrom (when set). */
    List<HourSpanDto> plan(AgendaService.Snapshot s, LocalDate delivery, List<Double> durations, LocalDate paintFrom) {
        LocalDate notBefore = s.index().today().plusDays(1);
        if (paintFrom != null && notBefore.isBefore(paintFrom)) notBefore = paintFrom;
        Map<LocalDate, List<AgendaService.Busy>> taken = new HashMap<>();
        List<HourSpanDto> slots = new ArrayList<>();
        for (double duration : durations) {
            HourSpanDto found = null;
            for (LocalDate date = notBefore; date.isBefore(delivery); date = date.plusDays(1)) {
                var result = agendaService.findFreeSlot(s, date, duration, null, null,
                        taken.getOrDefault(date, List.of()), null, null);
                if (result.ok() && result.slot() != null) {
                    found = result.slot();
                    taken.computeIfAbsent(date, k -> new ArrayList<>())
                            .add(new AgendaService.Busy("new", found.startHour(), found.endHour()));
                    break;
                }
            }
            if (found == null) return null;
            slots.add(found);
        }
        return slots;
    }

    /** The slots are in ornament order (longest first), not in date order: a shorter one may fill an earlier gap. */
    private static Optional<LocalDate> lastPaintDate(List<HourSpanDto> slots) {
        return slots.stream().map(slot -> LocalDate.parse(slot.date())).max(Comparator.naturalOrder());
    }

    private static List<Double> durations(List<? extends Object> items) {
        List<Double> out = new ArrayList<>();
        for (Object o : items) {
            ItemKind kind = o instanceof ShopItemShape sh ? sh.kind() : ((ShopItemRequest) o).kind();
            boolean withName = o instanceof ShopItemShape sh ? sh.withName() : ((ShopItemRequest) o).withName();
            if (kind == ItemKind.CUSTOM) out.add(withName ? CUSTOM_WITH_NAME_HOURS : CUSTOM_HOURS);
        }
        // Longest first so the hardest ornaments get the earliest free time.
        out.sort(Comparator.reverseOrder());
        return out;
    }

    // ─── Checkout ───────────────────────────────────────────────────────────

    @Transactional
    public CheckoutResponse checkout(CheckoutRequest req, Map<String, MultipartFile> files, String clientIp) {
        if (!isOpen()) throw new StripeClient.ShopUnavailableException();
        boolean pickup = req.isPickup();
        if (req.deliveryKind() == DeliveryKind.DELIVERY) {
            throw new BadRequestException("Choose Post shipping or market pickup.").code("VALIDATION").field("deliveryKind");
        }
        if (pickup && req.deliveryDate() == null) {
            throw new BadRequestException("Choose a pickup day.").code("VALIDATION").field("deliveryDate");
        }
        if (!pickup) {
            AustrianPost.requireAddress(req.address());
            // A pre-order is confirmed as such (no date was shown); a parcel of the season by its arrival date.
            if (req.expectedArrivalTo() == null && !Boolean.TRUE.equals(req.preorder())) {
                throw new BadRequestException("Confirm the estimated arrival date.").code("VALIDATION").field("expectedArrivalTo");
            }
        }

        calendarService.lockSchedule();
        // Unpaid checkouts hold painting time and stock; cap how many can be open at once (counted under the lock).
        if (orderRepository.countByCheckoutStatusAndStatusNot(CheckoutStatus.PENDING, "CANCELLED") >= Math.max(1, props.shop().maxOpenCheckouts())) {
            throw new com.artwithgab.awg_tracking.exception.TooManyRequestsException()
                    .code("TOO_MANY_OPEN_CHECKOUTS");
        }
        String clientHash = hashClientIp(clientIp);
        if (orderRepository.countPendingForEmail(CheckoutStatus.PENDING, req.email().trim().toLowerCase(Locale.ROOT)) >= 2
                || orderRepository.countByCheckoutStatusAndCheckoutClientHashAndStatusNot(CheckoutStatus.PENDING, clientHash, "CANCELLED") >= 2) {
            throw new com.artwithgab.awg_tracking.exception.TooManyRequestsException().code("PENDING_CHECKOUT_LIMIT");
        }
        AgendaService.Snapshot s = agendaService.snapshot();
        LocalDate today = s.index().today();
        MarketDay pickupDay = null;
        // Read under the schedule lock, the same lock a price or mode change takes.
        var prices = pricingService.current();
        if (pickup) {
            pickupDay = prices.preorderForced() ? null : webPickupDay(s.index(), req.deliveryDate(), req.marketDayId()).orElse(null);
            if (pickupDay == null || req.deliveryDate().isBefore(firstWebPickupDay(today))
                    || req.deliveryDate().isAfter(today.plusDays(props.shop().maxDaysAhead()))
                    || req.deliveryDate().isAfter(seasonEnd()) || !hasPickupWindow(pickupDay)) {
                throw new BadRequestException("Choose one of the offered market days.").code("PICKUP_DAY_INVALID").field("deliveryDate");
            }
            if (!isPickupTimeAllowed(pickupDay, req.pickupTime())) {
                throw new BadRequestException("Choose a pickup time while the stall is open.").code("PICKUP_TIME_INVALID").field("pickupTime");
            }
        }

        // Validate items before reserving anything.
        requireCustomOnly(req.items());
        for (int n = 0; n < req.items().size(); n++) {
            ShopItemRequest item = req.items().get(n);
            if (item.color() == null || !item.color().isOffered()) {
                throw new BadRequestException("Choose a color for each ornament.").code("VALIDATION").field("items[" + n + "].color");
            }
            if (item.withName()) {
                pricingService.requireBackName(item.backName(), null, "items[" + n + "].backName");
            }
            // A missing size (page loaded before sizes existed) is sold as big; see PricingService.requireSize.
            if (item.finish() == null) {
                throw new BadRequestException("Choose shiny or matte for each ornament.").code("VALIDATION").field("items[" + n + "].finish");
            }
            {
                // The pet's name is optional: customers are only asked for a name when it is painted on the back.
                if (item.photos() == null || item.photos().isEmpty()) throw new BadRequestException("Add at least one photo for each ornament.");
                for (FormPhotoRef ref : item.photos()) {
                    if (!files.containsKey("photo-" + ref.id())) throw new BadRequestException("A photo could not be uploaded. Add it again.");
                }
            }
        }

        // Re-plan under the lock: someone may have taken the time since the dates were listed.
        List<ShopItemRequest> customs = req.items().stream().filter(i -> i.kind() == ItemKind.CUSTOM)
                .sorted(Comparator.comparing((ShopItemRequest i) -> i.withName() ? 0 : 1)).toList();
        List<HourSpanDto> slots;
        PostShipping.Window window = null;
        boolean preorder = false;
        if (pickup) {
            slots = plan(s, req.deliveryDate(), durations(customs));
            if (slots == null) {
                throw new ConflictException("That pickup day just filled up. Choose another day.").code("DAY_FULL").field("deliveryDate");
            }
        } else {
            var shipping = planPost(s, durations(customs), prices)
                    .orElseThrow(() -> new ConflictException("Post shipping is no longer available.")
                            .code("SHIPPING_UNAVAILABLE").field("delivery"));
            window = shipping.window();
            preorder = shipping.preorder();
            // What the customer agreed to must still be what they get. A pre-order was shown as a month: it must
            // still be one and not ship in a later month. A date must not have slipped; a page from before
            // pre-orders existed shows a pre-order as dates, and those are held like any other date.
            boolean dateHeld = req.expectedArrivalTo() != null && !window.arrivalTo().isAfter(req.expectedArrivalTo());
            boolean agreed;
            if (Boolean.TRUE.equals(req.preorder())) {
                agreed = preorder && req.expectedShipMonth() != null
                        && !java.time.YearMonth.from(window.collectionDate()).isAfter(req.expectedShipMonth());
            } else if (Boolean.FALSE.equals(req.preorder())) {
                // The page showed this season's dates: a pre-order is not what was agreed, whatever its dates.
                agreed = !preorder && dateHeld;
            } else {
                agreed = dateHeld;
            }
            if (!agreed) {
                throw new ConflictException("The estimated arrival window changed. Confirm the new dates.")
                        .code("SHIPPING_WINDOW_CHANGED").field("delivery");
            }
            slots = shipping.slots();
        }

        for (HourSpanDto slot : slots) {
            s.assertPaintingLocation(LocalDate.parse(slot.date()), pickupDay);
        }

        Customer customer = new Customer();
        customer.setName(req.customerName().trim());
        customer.setEmail(req.email().trim());
        customer.setPhone(req.phone().trim());
        customerRepository.save(customer);

        Instant now = clock.instant();
        Order order = new Order();
        order.setCode(codeGenerator.generateCode());
        order.setFormToken(codeGenerator.generateFormToken());
        order.setCustomer(customer);
        order.setCreatedAt(now);
        order.setSource(OrderSource.WEB);
        order.setCheckoutStatus(CheckoutStatus.PENDING);
        order.setCheckoutExpiresAt(now.plusSeconds(15 * 60));
        order.setCheckoutClientHash(clientHash);
        order.setPaymentState(PaymentState.UNPAID);
        order.setFormSubmitted(true);
        order.setPreorder(preorder);
        if (req.locale() != null) order.setLocale(req.locale());
        applyAttribution(order, req.attribution());
        BigDecimal deliveryFee = pickup ? BigDecimal.ZERO : prices.shippingFee();
        order.setDeliveryAddress(pickup ? null : OrderService.toAddress(req.address()));
        order.setDeliveryFee(deliveryFee);

        BigDecimal total = deliveryFee;
        int position = 0;
        int slotIndex = 0;
        Map<OrderItem, ShopItemRequest> sources = new LinkedHashMap<>();
        for (ShopItemRequest row : customsFirst(req.items(), customs)) {
            OrderItem item = new OrderItem();
            boolean custom = row.kind() == ItemKind.CUSTOM;
            boolean withName = custom && row.withName();
            item.setItemKind(row.kind());
            item.setWithName(withName);
            item.setCustomColor(custom ? row.color() : null);
            item.setCustomFinish(custom ? row.finish() : null);
            item.setOrnamentSize(PricingService.requireSize(row.kind(), row.size(), "items[" + position + "].size"));
            item.setCost(pricingService.itemCost(row.kind(), item.getOrnamentSize(), withName));
            item.setNameExtra(pricingService.nameExtraFor(row.kind(), withName));
            item.setProductionStatus(custom ? ProductionStatus.NOT_STARTED : ProductionStatus.FINISHED);
            item.setPosition(position++);
            item.setDeliveryKind(pickup ? DeliveryKind.MARKET : DeliveryKind.POST);
            if (pickup) {
                item.setHandoffDate(req.deliveryDate());
                item.setHandoffDay(pickupDay);
                item.setPickUpTime(req.pickupTime());
            } else {
                item.setHandoffDate(window.collectionDate());
                item.setArrivalFrom(window.arrivalFrom());
                item.setArrivalTo(window.arrivalTo());
            }
            item.setPetName(row.petName() == null ? "" : row.petName().trim());
            item.setNote(row.note() == null ? "" : row.note().trim());
            if (withName && row.backName() != null) {
                String back = row.backName().trim().toUpperCase(Locale.ROOT);
                item.setNameInOrnament(back);
            }
            if (custom) {
                HourSpanDto slot = slots.get(slotIndex++);
                LocalDate date = LocalDate.parse(slot.date());
                item.setPaintStart(date.atTime(Hours.toTime(slot.startHour())));
                item.setPaintEnd(date.atTime(Hours.toTime(slot.endHour())));
            }
            inventoryService.deductItem(item);
            total = total.add(item.getCost());
            item.setOrder(order);
            order.getOrderItems().add(item);
            sources.put(item, row);
        }
        order.setTotal(total);
        orderRepository.saveAndFlush(order);

        // Files are not transactional: if anything below fails, delete what was written so a failed
        // checkout leaves no orphan uploads (the DB rows roll back on their own).
        List<StoredPhoto> written = new ArrayList<>();
        StripeClient.Session session;
        try {
            for (var entry : sources.entrySet()) {
                ShopItemRequest row = entry.getValue();
                if (row.photos() == null) continue;
                // The position in the request, not in `sources`: custom ornaments are planned first.
                int index = req.items().indexOf(row);
                for (FormPhotoRef ref : row.photos()) {
                    StoredPhoto stored = photoStorage.store(files.get("photo-" + ref.id()), entry.getKey().getId(), ref.name(), index);
                    written.add(stored);
                    entry.getKey().getPhotos().add(new PhotoRef(stored.getId(), stored.getOriginalName()));
                }
            }

            List<StripeClient.Line> lines = new ArrayList<>();
            for (OrderItem item : order.getOrderItems()) {
                String name = "Custom pet ornament" + (item.getOrnamentSize() == null ? "" : " " + item.getOrnamentSize().centimetres() + " cm") + (item.getPetName().isBlank() ? "" : " · " + item.getPetName()) + (item.isWithName() ? " + name" : "");
                lines.add(new StripeClient.Line(name, item.getCost(), 1));
            }
            if (deliveryFee.signum() > 0) lines.add(new StripeClient.Line("Versand per Post", deliveryFee, 1));
            session = stripe.createCheckoutSession(order.getId().toString(), order.getCode(),
                    customer.getEmail(), lines, clock.instant().plusSeconds(32 * 60));
            order.setStripeSessionId(session.id());
        } catch (RuntimeException e) {
            written.forEach(photoStorage::deleteFile);
            throw e;
        }
        return new CheckoutResponse(order.getCode(), order.getFormToken(), session.url());
    }

    private static List<ShopItemRequest> customsFirst(List<ShopItemRequest> all, List<ShopItemRequest> customsInPlanOrder) {
        List<ShopItemRequest> out = new ArrayList<>(customsInPlanOrder);
        all.stream().filter(i -> i.kind() != ItemKind.CUSTOM).forEach(out::add);
        return out;
    }

    // ─── Stripe webhook ─────────────────────────────────────────────────────

    /** Handles a verified Stripe event. Idempotent: replays of the same event change nothing. */
    @Transactional
    public void handleEvent(JsonNode event) {
        String type = event.path("type").asString("");
        JsonNode session = event.path("data").path("object");
        String sessionId = session.path("id").asString("");
        if (sessionId.isEmpty()) return;
        // Same lock as checkout and the cleanup job, so "completed" and "expired" never race.
        calendarService.lockSchedule();
        Optional<Order> found = orderRepository.findByStripeSessionId(sessionId);
        if (found.isEmpty()) {
            if ("paid".equals(session.path("payment_status").asString(""))) {
                log.error("PAID Stripe session {} has no order (released?) — refund or recreate it manually", sessionId);
            } else {
                log.warn("Stripe event {} for unknown session {}", type, sessionId);
            }
            return;
        }
        Order order = found.get();
        if (order.isCancelled()) {
            if ("paid".equals(session.path("payment_status").asString(""))) log.error("Paid Stripe session {} belongs to a cancelled order; review refund manually", sessionId);
            return;
        }
        switch (type) {
            case "checkout.session.completed", "checkout.session.async_payment_succeeded" -> {
                if (order.getCheckoutStatus() == CheckoutStatus.PENDING) confirmIfPaid(order, session);
            }
            case "checkout.session.expired", "checkout.session.async_payment_failed" -> {
                if (order.getCheckoutStatus() == CheckoutStatus.PENDING) release(order);
            }
            default -> {
                // Other events are not used.
            }
        }
    }

    /** Expire overdue sessions, or reconcile payments completed before expiration. */
    @Scheduled(fixedDelayString = "PT1M")
    @Transactional
    public void releaseExpired() {
        Instant cutoff = clock.instant();
        if (orderRepository.findByCheckoutStatusAndCheckoutExpiresAtBeforeAndStatusNot(CheckoutStatus.PENDING, cutoff, "CANCELLED").isEmpty()) return;
        calendarService.lockSchedule();
        for (Order order : orderRepository.findByCheckoutStatusAndCheckoutExpiresAtBeforeAndStatusNot(CheckoutStatus.PENDING, cutoff, "CANCELLED")) {
            if (order.getStripeSessionId() == null) {
                release(order);
                continue;
            }
            try {
                String status = stripe.expireOrReconcile(order.getStripeSessionId());
                if ("expired".equals(status)) release(order);
                else if ("complete".equals(status)) confirmIfPaid(order, stripe.retrieveSession(order.getStripeSessionId()));
            } catch (RuntimeException e) {
                log.warn("Could not expire or reconcile Stripe session for order {}; will retry", order.getCode());
            }
        }
    }

    private static String hashClientIp(String ip) {
        try {
            byte[] digest = java.security.MessageDigest.getInstance("SHA-256").digest(ip.getBytes(java.nio.charset.StandardCharsets.UTF_8));
            return java.util.HexFormat.of().formatHex(digest);
        } catch (java.security.NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }

    private void confirmIfPaid(Order order, JsonNode session) {
        if (!"paid".equals(session.path("payment_status").asString(""))) return;
        long expectedCents = order.getTotal().movePointRight(2).longValueExact();
        if (session.path("amount_total").asLong(-1) != expectedCents || !"eur".equalsIgnoreCase(session.path("currency").asString(""))) {
            log.error("Stripe amount mismatch for order {}: got {} {}", order.getCode(),
                    session.path("amount_total").asLong(-1), session.path("currency").asString(""));
            // Keep the order (it may be paid) but stop the automatic release; staff checks it in Stripe.
            if (order.getCheckoutStatus() == CheckoutStatus.PENDING) {
                order.setCheckoutClientHash(null);
                order.setCheckoutStatus(CheckoutStatus.REVIEW);
                events.publishEvent(OrderNotification.from(order, OrderNotification.Kind.PAYMENT_REVIEW));
            }
            return;
        }
        buyMetrics.paid();
        order.setCheckoutClientHash(null);
        order.setCheckoutStatus(CheckoutStatus.CONFIRMED);
        order.setPaymentState(PaymentState.PAID);
        order.setPaymentMethod(PaymentMethod.CARD);
        order.setAmountPaid(order.getTotal());
        events.publishEvent(OrderNotification.from(order, OrderNotification.Kind.WEB_PAID));
        log.info("Web order {} paid", order.getCode());
    }

    /** Deletes an unpaid web order and gives back its stock, slots and photos. */
    void release(Order order) {
        orderService.deleteAndRestock(order);
        log.info("Released unpaid web order {}", order.getCode());
    }

    /** Stores where the customer came from; values are cleaned first, so only short plain labels are kept. */
    static void applyAttribution(Order order, com.artwithgab.awg_tracking.dto.common.AttributionDto raw) {
        var a = raw == null ? null : raw.cleaned();
        if (a == null) return;
        order.setUtmSource(a.source());
        order.setUtmMedium(a.medium());
        order.setUtmCampaign(a.campaign());
        order.setUtmContent(a.content());
        order.setUtmTerm(a.term());
        order.setReferrerHost(a.referrerHost());
        order.setLandingPath(a.landingPath());
    }
}
