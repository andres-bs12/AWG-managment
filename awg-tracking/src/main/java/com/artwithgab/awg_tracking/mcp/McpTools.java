package com.artwithgab.awg_tracking.mcp;

import com.artwithgab.awg_tracking.dto.market.MarketDayDto;
import com.artwithgab.awg_tracking.dto.market.MarketDto;
import com.artwithgab.awg_tracking.dto.market.SaveMarketDayRequest;
import com.artwithgab.awg_tracking.dto.market.SaveMarketRequest;
import com.artwithgab.awg_tracking.dto.market.SaveMarketResponse;
import com.artwithgab.awg_tracking.dto.order.OrderDto;
import com.artwithgab.awg_tracking.enums.DeliveryKind;
import com.artwithgab.awg_tracking.enums.ItemKind;
import com.artwithgab.awg_tracking.enums.ProductionStatus;
import com.artwithgab.awg_tracking.exception.ApiException;
import com.artwithgab.awg_tracking.model.StaffUser;
import com.artwithgab.awg_tracking.service.AgendaService;
import com.artwithgab.awg_tracking.service.InventoryService;
import com.artwithgab.awg_tracking.service.MarketService;
import com.artwithgab.awg_tracking.service.MarketStockService;
import com.artwithgab.awg_tracking.service.OrderService;
import com.artwithgab.awg_tracking.support.CalendarRules;
import io.modelcontextprotocol.common.McpTransportContext;
import io.modelcontextprotocol.server.McpStatelessServerFeatures.SyncToolSpecification;
import io.modelcontextprotocol.spec.McpSchema;
import lombok.extern.slf4j.Slf4j;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.stereotype.Component;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ObjectNode;

import java.math.BigDecimal;
import java.time.Clock;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.function.Function;

/**
 * The MCP tools. Each one calls an existing service, exactly as the staff REST controllers do, so
 * business rules and error messages stay in one place. Read tools are side-effect free; write
 * tools only act with {@code confirm=true} and otherwise return a preview. The only payment the
 * connector records is a finished stock piece sold and paid in full at an open stall (New sale,
 * then collect-and-hand-over). No cancellations, refunds or payment edits; the only deletion is a
 * market day, which the service refuses while the day has orders, sales, pickups or painting.
 */
@Slf4j
@Component
@ConditionalOnProperty(prefix = "awg.mcp", name = "enabled", havingValue = "true")
public class McpTools {
    /** Capability tokens, photo payloads and bulky calendar copies never leave through the connector. */
    private static final Set<String> HIDDEN_FIELDS = Set.of("trackToken", "formToken", "photos", "photoUrl",
            "dataUrl", "hasUploadedPhoto", "markets", "marketDays", "itemIds", "customerId");

    /** Contact data only leaves through get_customer_contact, one order at a time. */
    private static final Set<String> CONTACT_FIELDS = Set.of("phone", "email", "address", "addressLabel");
    private static final int MAX_SEASON_DAYS = 120;
    private static final Map<Character, String> STOCK_COLORS = Map.of('R', "red", 'W', "wine", 'G', "green", 'C', "beige");
    private static final Map<Character, String> STOCK_FINISHES = Map.of('S', "shiny", 'M', "matte");
    /** The ten pieces seeded in V15: their photo ships with the staff app, so their photo column is empty. */
    private static final Set<String> STOCK_WITH_BUNDLED_PHOTO = Set.of("RM01", "RM02", "RM03", "RM04", "RM05", "WS01", "WM01", "GS01", "CS01", "CS02");

    private final OrderService orderService;
    private final AgendaService agendaService;
    private final MarketService marketService;
    private final MarketStockService marketStockService;
    private final InventoryService inventoryService;
    private final JsonMapper json;
    private final com.artwithgab.awg_tracking.service.CalendarService calendarService;
    private final com.artwithgab.awg_tracking.service.PaintingDayService paintingDayService;
    private final com.artwithgab.awg_tracking.service.PricingService pricingService;
    private final com.artwithgab.awg_tracking.service.StatsService statsService;
    private final com.artwithgab.awg_tracking.service.PostTrackingService postTracking;
    private final com.artwithgab.awg_tracking.service.PackingService packing;
    private final org.springframework.transaction.support.TransactionTemplate transactions;
    private final Clock clock;
    private final ZoneId zone;
    /** Origin of the staff app, for links the chat hands to the owner; empty when not configured. */
    private final String siteUrl;

    public McpTools(OrderService orderService, AgendaService agendaService, MarketService marketService,
                    MarketStockService marketStockService, InventoryService inventoryService, JsonMapper json,
                    com.artwithgab.awg_tracking.service.CalendarService calendarService,
                    com.artwithgab.awg_tracking.service.PaintingDayService paintingDayService,
                    com.artwithgab.awg_tracking.service.PricingService pricingService,
                    org.springframework.transaction.support.TransactionTemplate transactions,
                    Clock clock, com.artwithgab.awg_tracking.config.AwgProperties props,
                    com.artwithgab.awg_tracking.service.StatsService statsService,
                    com.artwithgab.awg_tracking.service.PostTrackingService postTracking,
                    com.artwithgab.awg_tracking.service.PackingService packing) {
        this.statsService = statsService;
        this.postTracking = postTracking;
        this.packing = packing;
        this.calendarService = calendarService;
        this.paintingDayService = paintingDayService;
        this.pricingService = pricingService;
        this.transactions = transactions;
        this.orderService = orderService;
        this.agendaService = agendaService;
        this.marketService = marketService;
        this.marketStockService = marketStockService;
        this.inventoryService = inventoryService;
        this.json = json;
        this.clock = clock;
        this.zone = ZoneId.of(props.zone() == null ? "Europe/Vienna" : props.zone());
        String site = props.shop() == null ? null : props.shop().publicBaseUrl();
        this.siteUrl = site == null ? "" : site.trim().replaceAll("/+$", "");
    }

    public List<SyncToolSpecification> specifications() {
        return List.of(
                read("search_orders", "Search orders",
                        "Find orders by order code, customer name or phone digits (at least 2 characters). Returns up to the latest matches with payment state and next pickup date.",
                        schema(Map.of("query", str("Code, name or phone, e.g. 'Müller' or 'K7Q2'")), List.of("query")),
                        a -> orderService.search(requiredString(a, "query"))),
                read("get_order", "Get order",
                        "Full order by code (e.g. 'K7Q2ZX') or id: customer name and phone (customerPhone), items with size (big 10 cm or medium 8 cm), colour, finish, name, production and handover, painting blocks and payments. "
                                + "A web order also has attribution: where the customer came from (UTM source, medium and campaign, referring site, first page), or null.",
                        schema(Map.of("code", str("Order code"), "id", str("Order UUID")), List.of()),
                        this::getOrder),
                contact("get_customer_contact", "Customer contact",
                        "Phone, e-mail and shipping address of the customer of ONE order (by code). Use when the owner asks how to e-mail or ship to that customer; get_order also returns the phone, other tools never return contact data.",
                        schema(Map.of("code", str("Order code")), List.of("code"))),
                read("get_agenda_day", "Agenda of a day",
                        "Painting sessions and pickups/shipments for one day, plus which market is open and where Gaby paints. Defaults to today (Europe/Vienna).",
                        schema(Map.of("date", str("YYYY-MM-DD; omit for today")), List.of()),
                        a -> withDate(a, agendaService.getDay(optionalDate(a, "date")))),
                read("list_market_stock", "Numbered market stock",
                        "Ready-made ornaments sold at the stall, one row per numbered piece (e.g. WM03 = wine matte #3), with status unpainted/painted/sold. Filter by colour (red, wine, green, beige), finish (shiny, matte) or status. Includes counts.",
                        schema(Map.of("color", str("red, wine, green or beige"), "finish", str("shiny or matte"),
                                "status", str("unpainted, painted or sold")), List.of()),
                        this::marketStock),
                read("next_free_stock_piece", "Next free stock piece",
                        "The first numbered stock piece of a colour and finish that is still free: status unpainted and never had a photo. Use it for 'add this new one to shiny red'. "
                                + "Returns its id (e.g. RS07) and stockUrl, the page of that piece in the staff app, where the owner adds the photo and marks it painted. "
                                + "A photo pasted in the chat cannot be sent to AWG, so give the owner that link instead of trying to upload it.",
                        schema(Map.of("color", str("red, wine, green or beige"), "finish", str("shiny or matte")), List.of("color", "finish")),
                        this::nextFreeStockPiece),
                read("list_inventory", "Base inventory",
                        "Unpainted bases for custom orders per colour, finish and size (big 10 cm / medium 8 cm), and the unnumbered finished-ornament counter.",
                        schema(Map.of(), List.of()),
                        a -> inventoryService.list()),
                read("list_markets", "Markets and days",
                        "All markets with stall number, season dates, cost and their opening days and hours.",
                        schema(Map.of(), List.of()),
                        a -> markets()),
                read("list_recent_orders", "Recent orders",
                        "Orders created between two dates (Europe/Vienna), newest first, up to 50: code, customer name, source (stall or web), payment state, total, items and next handoff date. Use it for 'new orders since yesterday' or 'sales this week'.",
                        schema(Map.of("from", str("YYYY-MM-DD, first day included; omit for yesterday"),
                                "to", str("YYYY-MM-DD, last day included; omit for today"),
                                "source", str("stall or web; omit for both")), List.of()),
                        this::recentOrders),
                read("get_sales_stats", "Sales statistics",
                        "Statistics for a date range (Europe/Vienna, both days included), the same as the Statistics screen: revenue, received and still to collect, orders and ornaments, "
                                + "stall vs web, where paid web orders came from (webSources: Instagram, Google, a campaign tag, or 'direct'), colours, pickup vs Post and website visits with the shop funnel. "
                                + "Cancelled orders and unpaid web checkouts are not counted. Use it for 'how did we do this week' or 'which ads brought orders'.",
                        schema(Map.of("from", str("YYYY-MM-DD, first day included; omit for the last 7 days"),
                                "to", str("YYYY-MM-DD, last day included; omit for today")), List.of()),
                        this::salesStats),
                read("list_shipments", "Post shipments",
                        "Post parcels in three lists. toShip: orders still at home with their Post day, late (the day passed), ready (every ornament painted), "
                                + "postcode and city. sent: parcels handed to Post and not delivered, with the tracking number, post.at link and the state post.at last reported "
                                + "(status, statusDetail in Post's words, place, time; attention=true with a reason: pickup = waits at a post office and the customer has no e-mail, uncollected = still there after 5 days, stalled = no scan for 4 days, returned = Post says it comes back, unknown = a state the app has no name for; mail = the parcel e-mail the customer got last; delivery = how a delivered parcel arrived: hand, mailbox, parcel_box, post_office or other). "
                                + "delivered: parcels post.at reported delivered. postDown=true means post.at has not answered for several checks and the states may be old. The server checks post.at every hour from 6 to 21 h; checkNow=true checks first (at most every two minutes). "
                                + "Use it to match a Post receipt the owner shows in the chat (names, postcodes, numbers) before set_tracking_number.",
                        schema(Map.of("checkNow", Map.of("type", "boolean", "description", "true asks post.at now before answering")), List.of()),
                        this::shipments),
                write("set_tracking_number", "Set tracking number",
                        "Saves the Post tracking number of ONE order (e.g. read from a Post receipt). If the parcel is not marked handed to Post yet, it is marked now: "
                                + "the customer gets the 'on its way' e-mail with the post.at link (every ornament in it must be painted, the address set and the order paid). "
                                + "If it already left, the number goes to the customer by e-mail at the next check of post.at (every hour), once post.at knows it and unless the parcel was already delivered. A number already saved on another order is allowed (two orders can travel in one parcel) and flagged in the preview. "
                                + "Orders whose payment is in review are refused. "
                                + "Without confirm=true it only returns a preview; call again with confirm=true after the owner agrees. For several parcels, show the owner all the previews first.",
                        schema(Map.of(
                                "orderCode", str("Order code, e.g. AWGK7Q2ZX"),
                                "trackingNumber", str("Post parcel number, 8–40 letters or digits (spaces are removed)"),
                                "confirm", confirmSchema()), List.of("orderCode", "trackingNumber")),
                        this::setTrackingNumber),
                write("set_shipment_note", "Set parcel note",
                        "Saves a short note on the Post parcel of ONE order for anything special (e.g. 'the neighbour at door 4 took it', 'customer called, collects Monday'). "
                                + "Only for a parcel that already left: staff see it in Deliveries -> Post -> Sent / Delivered. It replaces the note saved before; an empty note removes it. Up to 300 characters. "
                                + "Without confirm=true it only returns a preview; call again with confirm=true after the owner agrees.",
                        schema(Map.of(
                                "orderCode", str("Order code, e.g. AWGK7Q2ZX"),
                                "note", str("The note; empty removes it"),
                                "confirm", confirmSchema()), List.of("orderCode", "note")),
                        this::setShipmentNote),
                write("set_delivered_by_hand", "Delivered by hand",
                        "The owner brought the Post parcel of ONE order to the customer himself (owner, 2026-12-19: a parcel without a tracking number is "
                                + "delivered by hand). Only for a parcel still to ship (it must be painted and paid). "
                                + "It moves to Deliveries -> Post -> Delivered as 'By hand'; the customer gets only the thank-you e-mail (once), never the "
                                + "'on its way with Austrian Post' e-mail. Refused if the parcel has a Post tracking number. "
                                + "Without confirm=true it only returns a preview; call again with confirm=true after the owner agrees.",
                        schema(Map.of(
                                "orderCode", str("Order code, e.g. AWGK7Q2ZX"),
                                "confirm", confirmSchema()), List.of("orderCode")),
                        this::setDeliveredByHand),
                read("find_painted_ornament", "Find painted ornament",
                        "Whose is this ornament? Painted ornaments that have not left yet, searched by the pet's name, the name painted on the back or the customer's name (text, "
                                + "accents and case ignored), and/or colour (red, green, beige, wine), finish (shiny, matte) and size (big, medium). Up to 20, earliest handoff first: "
                                + "order code, customer, pet and back name, delivery (post, market or vienna) with its day and the market or the Post postcode and city, how many "
                                + "ornaments leave together in that order (pack them together), whether it is paid and the staff note.",
                        schema(Map.of(
                                "text", str("Pet name, back name or customer name, e.g. 'Lola'"),
                                "color", str("red, green, beige or wine"),
                                "finish", str("shiny or matte"),
                                "size", str("big or medium")), List.of()),
                        this::findPainted),
                read("list_needs_attention", "Needs attention",
                        "Web orders waiting for Stripe confirmation or flagged for payment review.",
                        schema(Map.of(), List.of()),
                        a -> orderService.needingAttention()),
                write("create_market", "Create market",
                        "Creates a new market season with its opening days. Days must be Friday, Saturday or Sunday inside the season (opening-week exceptions allowed by the app). "
                                + "Without confirm=true it only returns a preview; call again with confirm=true after the owner agrees.",
                        schema(Map.of(
                                "name", str("Market name"),
                                "startDate", str("Season start YYYY-MM-DD"),
                                "finishDate", str("Season end YYYY-MM-DD"),
                                "stall", Map.of("type", "integer", "minimum", 1, "description", "Stall number"),
                                "totalCost", Map.of("type", "number", "minimum", 0, "description", "Season cost in EUR (0 if unknown)"),
                                "days", Map.of("type", "array", "description", "Opening days", "items", dayItemSchema()),
                                "confirm", confirmSchema()), List.of("name", "startDate", "finishDate", "stall", "days")),
                        this::createMarket),
                write("add_market_day", "Add market day",
                        "Adds one opening day to an existing market (use list_markets for the id). If the date is outside the season, the season is extended to include it. "
                                + "Without confirm=true it only returns a preview; call again with confirm=true after the owner agrees.",
                        schema(Map.of(
                                "marketId", str("Market UUID from list_markets"),
                                "date", str("YYYY-MM-DD (Friday, Saturday or Sunday)"),
                                "openHour", Map.of("type", "number", "description", "Opening hour, e.g. 11 or 10.5"),
                                "closeHour", Map.of("type", "number", "description", "Closing hour, e.g. 20"),
                                "confirm", confirmSchema()), List.of("marketId", "date", "openHour", "closeHour")),
                        this::addMarketDay),
                write("set_painting_hours", "Set painting hours",
                        "Sets the hours Gaby paints on one day (the gear in the Agenda), or closes/opens the day for painting. The daily maximum is recalculated from the hours. Existing bookings are never moved: the preview lists any that would fall outside the new hours. "
                                + "Without confirm=true it only returns a preview; call again with confirm=true after the owner agrees.",
                        schema(Map.of(
                                "date", str("YYYY-MM-DD; omit for today"),
                                "openHour", Map.of("type", "number", "description", "Start, e.g. 10 or 10.25 (15-minute steps)"),
                                "closeHour", Map.of("type", "number", "description", "End, e.g. 13"),
                                "open", Map.of("type", "boolean", "description", "false closes the day for painting, true opens it"),
                                "confirm", confirmSchema()), List.of()),
                        this::setPaintingHours),
                write("set_painting_market", "Set painting market",
                        "Sets at which market Gaby paints on one day (\"Gaby paints at\" in the Agenda). Pickups already agreed stay at their market: the ornaments are carried there. "
                                + "Only when the owner asks to move them, movePickups=true moves the same-day pickups still to paint to this market (an hour before it opens becomes its opening hour). Finished or handed-over ornaments never change. "
                                + "Without confirm=true it only returns a preview listing those pickups; call again with confirm=true after the owner agrees.",
                        schema(Map.of(
                                "date", str("YYYY-MM-DD; omit for today"),
                                "marketId", str("Market UUID from list_markets; it must be open that day"),
                                "movePickups", Map.of("type", "boolean", "description", "true moves the same-day pickups still to paint to this market; omit it to leave every pickup where it is"),
                                "confirm", confirmSchema()), List.of("marketId")),
                        this::setPaintingMarket),
                read("list_late_sessions", "Late paint sessions",
                        "Paint sessions whose time is over while the personalised ornament is still not painted, oldest first: sessions on a past day, "
                                + "and today's sessions that never started and whose end has passed. Per session: order code, item id, size, colour, finish, "
                                + "production status, paint date and hours, whether the form is complete (reference photo, and the name if one was paid for), "
                                + "and the delivery (kind, date, pickup hour, market). Use move_paint_session to re-plan them.",
                        schema(Map.of(), List.of()),
                        a -> lateSessions()),
                write("move_paint_session", "Move paint session",
                        "Moves the paint session of one personalised ornament to another day and/or time, with the same rules as the Agenda: painting hours, daily limit, "
                                + "no overlap, not in the past, and finishing before its pickup or on/before its Post day. Only a not-started session moves; one being painted "
                                + "only changes its end, unless it was left unfinished on a past day (then it moves too). If the new time would be after the current pickup or Post day, call change_delivery first. "
                                + "itemId is needed only when the order has several unpainted personalised ornaments (the error lists them). "
                                + "Without confirm=true it only returns a preview (from → to and the delivery); call again with confirm=true after the owner agrees.",
                        schema(Map.of(
                                "orderCode", str("Order code, e.g. AWGK7Q2ZX"),
                                "itemId", str("Ornament id; only when the order has several unpainted personalised ornaments"),
                                "date", str("New paint day YYYY-MM-DD; omit for today"),
                                "startHour", Map.of("type", "number", "description", "New start, e.g. 16.5 for 16:30"),
                                "endHour", Map.of("type", "number", "description", "New end; omit to keep the session's length"),
                                "confirm", confirmSchema()), List.of("orderCode", "startHour")),
                        this::movePaintSession),
                write("change_delivery", "Change delivery",
                        "Changes when (and how) one ornament reaches the customer. postDate (any working day from today) sets the Post day: it moves the whole Post parcel "
                                + "of the order and recalculates the arrival; on an ornament with a market pickup it switches that ornament to Post. "
                                + "marketDayId (+ pickupHour, a full hour within market hours) sets a market pickup; on a Post ornament it switches that ornament to a pickup. "
                                + "Give postDate or marketDayId, never both. The paint session is not moved: when the ornament should be painted after its current pickup "
                                + "or Post day, change the delivery first and then use move_paint_session. No e-mail is sent to the customer; Track shows the new day. "
                                + "Without confirm=true it only returns a preview (old → new); call again with confirm=true after the owner agrees.",
                        schema(Map.of(
                                "orderCode", str("Order code, e.g. AWGK7Q2ZX"),
                                "itemId", str("Ornament id; needed when several ornaments of the order could change (the error lists them)"),
                                "postDate", str("New Post day YYYY-MM-DD (Mon–Fri, not a public holiday)"),
                                "marketDayId", str("Market day id from list_markets for a market pickup"),
                                "pickupHour", Map.of("type", "number", "description", "Pickup hour, e.g. 17; needed for a personalised ornament"),
                                "confirm", confirmSchema()), List.of("orderCode")),
                        this::changeDelivery),
                write("record_stock_sale", "Record stock sale",
                        "Records that a numbered ready-made ornament (e.g. WM03) was sold today at a market stall that is open today, paid in full by cash or card and taken away now — the same as New sale → finished → Paid → handed over. "
                                + "Only for ready-made pieces: a personalised ornament needs New sale in the staff app. "
                                + "Leave marketId out when the owner does not name the stall: with one stall open today it is that one, with two open the answer lists them and the owner chooses. "
                                + "soldFor is the price actually charged when it was sold for less than the list price (never more); leave it out for the list price. "
                                + "Without confirm=true it only returns a preview with the stall and the price; call again with confirm=true after the owner agrees.",
                        schema(Map.of(
                                "ornamentId", str("Numbered piece, e.g. WM03"),
                                "marketId", str("Market UUID from list_markets, open today; omit to use the only stall open today"),
                                "paymentMethod", str("cash or card"),
                                "soldFor", Map.of("type", "number", "description", "Price charged in EUR, e.g. 30; omit for the list price"),
                                "confirm", confirmSchema()), List.of("ornamentId", "paymentMethod")),
                        this::recordStockSale),
                destructive("delete_market_day", "Delete market day",
                        "Removes one opening day from a stall market (use list_markets for the id). The app refuses when that day has orders, sales, pickups or painting, so only empty days can go. "
                                + "Without confirm=true it only returns a preview; call again with confirm=true after the owner agrees.",
                        schema(Map.of(
                                "marketId", str("Market UUID from list_markets"),
                                "date", str("YYYY-MM-DD of the day to remove"),
                                "confirm", confirmSchema()), List.of("marketId", "date")),
                        this::deleteMarketDay));
    }

    // ---- read tools ----------------------------------------------------------------------

    private Object getOrder(Map<String, Object> a) {
        String code = optionalString(a, "code");
        String id = optionalString(a, "id");
        UUID orderId;
        if (id != null) {
            orderId = uuid(id, "id");
        } else if (code != null) {
            OrderDto order = orderService.getOrderByCode(code);
            orderId = UUID.fromString(order.id());
        } else {
            throw new ToolInputException("Give an order code or id.");
        }
        var bundle = orderService.getOrderBundle(orderId);
        // One order at a time, so staff can call the customer. E-mail and address stay in get_customer_contact.
        @SuppressWarnings("unchecked")
        Map<String, Object> out = json.convertValue(bundle, LinkedHashMap.class);
        // The staff page's parcel cell carries photos, pet names and the street: not for the connector.
        out.remove("parcel");
        String phone = bundle.customer() == null ? null : bundle.customer().phone();
        if (phone != null && !phone.isBlank()) {
            out.put("customerPhone", phone);
            log.info("MCP get_order with phone by staff user {} for order {}", currentStaff().getId(), orderId);
        }
        return out;
    }

    private Object shipments(Map<String, Object> a) {
        var lists = Boolean.TRUE.equals(a.get("checkNow")) ? postTracking.checkNow() : postTracking.list();
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("today", lists.today());
        out.put("lateToShip", lists.lateToShip());
        out.put("lastCheckedAt", lists.checkedAt());
        out.put("postDown", lists.postDown());
        out.put("toShip", postTracking.toShip());
        out.put("sent", lists.sent().stream().map(this::shipmentRow).toList());
        out.put("delivered", lists.delivered().stream().map(this::shipmentRow).toList());
        return out;
    }

    /** What the connector shows of a parcel that left (fixed 2026-12-18); fields added for the staff page stay out. */
    private static final List<String> SHIPMENT_ROW_KEYS = List.of("orderId", "code", "customerName", "phone", "address",
            "ornaments", "city", "sentOn", "trackingNumber", "trackingUrl", "statusKey", "status", "statusDetail",
            "statusPlace", "statusAt", "checkedAt", "deliveredAt", "delivery", "attention", "reason", "mail", "mailAt", "note");

    private Map<String, Object> shipmentRow(com.artwithgab.awg_tracking.dto.order.ShipmentsDto.Row row) {
        @SuppressWarnings("unchecked")
        Map<String, Object> all = json.convertValue(row, LinkedHashMap.class);
        Map<String, Object> out = new LinkedHashMap<>();
        for (String key : SHIPMENT_ROW_KEYS) if (all.containsKey(key)) out.put(key, all.get(key));
        return out;
    }

    private Object findPainted(Map<String, Object> a) {
        String text = optionalString(a, "text");
        String color = lower(optionalString(a, "color"));
        String finish = lower(optionalString(a, "finish"));
        String size = lower(optionalString(a, "size"));
        if ("champagne".equals(color)) color = "beige";
        if (text == null && color == null && finish == null && size == null) {
            throw new ToolInputException("Give a pet or back name, a customer name, a colour, a finish or a size.");
        }
        if (text != null && com.artwithgab.awg_tracking.service.PackingService.fold(text).isEmpty()) throw new ToolInputException("Give a name with letters.");
        if (color != null && !Set.of("red", "green", "beige", "wine", "grey", "white").contains(color)) throw new ToolInputException("Colour must be red, green, beige or wine.");
        if (finish != null && !Set.of("shiny", "matte").contains(finish)) throw new ToolInputException("Finish must be shiny or matte.");
        if (size != null && !Set.of("big", "medium").contains(size)) throw new ToolInputException("Size must be big or medium.");
        var found = packing.findPainted(text, color, finish, size);
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("count", found.size());
        out.put("ornaments", found);
        if (found.isEmpty()) out.put("note", "No painted ornament waiting to leave matches. Try fewer details, or search_orders for orders already handed over.");
        return out;
    }

    private McpSchema.CallToolResult setTrackingNumber(Map<String, Object> a, StaffUser user) {
        String number = requiredString(a, "trackingNumber").replaceAll("\\s+", "");
        com.artwithgab.awg_tracking.support.AustrianPost.trackingNumber(number);
        OrderDto order = orderService.getOrderByCode(requiredString(a, "orderCode"));
        UUID orderId = UUID.fromString(order.id());
        var bundle = orderService.getOrderBundle(orderId);
        var post = bundle.items().stream().filter(i -> i.delivery() != null && i.delivery().kind() == DeliveryKind.POST).toList();
        if (post.isEmpty()) throw new ToolInputException("Order " + order.code() + " has no Post parcel.");
        // The staff app stops these before the hand-over dialog; the connector must too.
        if (order.paymentReview() || order.onlinePaymentReview() || order.checkoutStatus() != null && !"confirmed".equalsIgnoreCase(order.checkoutStatus())) {
            throw new ToolInputException("Order " + order.code() + " has a payment still to check in Stripe. Check it in the staff app first.");
        }
        var other = postTracking.trackingNumberUsedBy(number, order.code());
        List<String> waiting = post.stream().filter(i -> !i.handedOver()).map(i -> i.id()).toList();
        List<UUID> ids = (waiting.isEmpty() ? post.stream().map(i -> i.id()).toList() : waiting).stream().map(UUID::fromString).toList();
        String customer = bundle.customer() == null || bundle.customer().name() == null || bundle.customer().name().isBlank() ? "customer pending" : bundle.customer().name();
        int leaving = waiting.isEmpty() ? post.size() : waiting.size();
        String who = order.code() + " (" + customer + ", " + leaving + (leaving == 1 ? " ornament" : " ornaments") + ")";
        String what = waiting.isEmpty()
                ? "Saves tracking number " + number + " on " + who + ". The parcel is already marked handed to Post. " + numberMailNote(order, bundle, number)
                : "Marks the Post parcel of " + who + " handed to Post with tracking number " + number
                        + ". The customer gets the 'on its way' e-mail with the post.at link.";
        if (!isConfirmed(a)) {
            dryRun(() -> {
                orderService.setHandedOver(orderId, true, ids, number);
                return null;
            });
            List<String> warnings = new ArrayList<>();
            if (order.trackingNumber() != null && !order.trackingNumber().equalsIgnoreCase(number)) {
                warnings.add("It replaces the number saved now: " + order.trackingNumber() + ".");
                if ("delivered".equals(postTracking.reportedState(orderId))) {
                    warnings.add("post.at already reported this parcel delivered; with the new number it is followed again from the start.");
                }
            }
            other.ifPresent(code -> warnings.add("Order " + code + " already has this number: right only if both orders travel in one parcel."));
            var address = post.stream().map(i -> i.delivery().address()).filter(java.util.Objects::nonNull).findFirst().orElse(null);
            if (address != null) warnings.add("Ships to " + String.join(" ", java.util.stream.Stream.of(address.postalCode(), address.city())
                    .filter(v -> v != null && !v.isBlank()).toList()) + ": compare it with the receipt.");
            return preview(what, warnings);
        }
        orderService.setHandedOver(orderId, true, ids, number);
        log.info("MCP set_tracking_number by staff user {} for order {}", user.getId(), orderId);
        Map<String, Object> saved = new LinkedHashMap<>();
        saved.put("orderCode", order.code());
        saved.put("trackingNumber", number);
        saved.put("trackingUrl", com.artwithgab.awg_tracking.support.AustrianPost.trackingUrl(number));
        return done("Saved. " + what, saved);
    }

    /** What happens with the customer's e-mail when a number is saved on a parcel that already left: only what is true. */
    private static String numberMailNote(OrderDto order, com.artwithgab.awg_tracking.dto.order.OrderBundleDto bundle, String number) {
        if (number.equalsIgnoreCase(order.trackingNumber())) return "It is the number already saved: nothing changes and no e-mail is sent.";
        String email = bundle.customer() == null ? null : bundle.customer().email();
        if (email == null || email.isBlank()) return "The customer has no e-mail on file: tell them the number yourself.";
        return "The customer gets the number by e-mail at the next check of post.at (within the hour), once post.at knows it; not if the parcel was already delivered.";
    }

    private McpSchema.CallToolResult setDeliveredByHand(Map<String, Object> a, StaffUser user) {
        OrderDto order = orderService.getOrderByCode(requiredString(a, "orderCode"));
        UUID orderId = UUID.fromString(order.id());
        var bundle = orderService.getOrderBundle(orderId);
        var post = bundle.items().stream().filter(i -> i.delivery() != null && i.delivery().kind() == DeliveryKind.POST).toList();
        if (post.isEmpty()) throw new ToolInputException("Order " + order.code() + " has no Post parcel.");
        if (order.paymentReview() || order.onlinePaymentReview() || order.checkoutStatus() != null && !"confirmed".equalsIgnoreCase(order.checkoutStatus())) {
            throw new ToolInputException("Order " + order.code() + " has a payment still to check in Stripe. Check it in the staff app first.");
        }
        // What is still at home goes by hand now. A parcel that already left has a number (Post delivers it) or is
        // delivered; setDeliveredByHand refuses both with a clear message.
        List<UUID> waiting = post.stream().filter(i -> !i.handedOver()).map(i -> UUID.fromString(i.id())).toList();
        Runnable act = waiting.isEmpty() ? () -> orderService.setDeliveredByHand(orderId)
                : () -> orderService.setHandedOver(orderId, true, waiting, null, null, true);
        String email = bundle.customer() == null ? null : bundle.customer().email();
        String mail = email == null || email.isBlank() ? "The customer has no e-mail on file: no e-mail is sent."
                : "The customer gets the thank-you e-mail now, unless it was already sent for this parcel.";
        String what = "Marks the Post parcel of " + order.code() + " as delivered by hand.";
        if (!isConfirmed(a)) {
            dryRun(() -> {
                act.run();
                return null;
            });
            return preview(what, List.of(mail));
        }
        act.run();
        log.info("MCP set_delivered_by_hand by staff user {} for order {}", user.getId(), orderId);
        Map<String, Object> saved = new LinkedHashMap<>();
        saved.put("orderCode", order.code());
        saved.put("delivery", "byHand");
        return done("Saved. " + what + " " + mail, saved);
    }

    private McpSchema.CallToolResult setShipmentNote(Map<String, Object> a, StaffUser user) {
        Object raw = a.get("note");
        String note = raw == null ? "" : String.valueOf(raw).strip();
        OrderDto order = orderService.getOrderByCode(requiredString(a, "orderCode"));
        UUID orderId = UUID.fromString(order.id());
        String what = note.isEmpty() ? "Removes the parcel note of " + order.code() + "." : "Saves on the parcel of " + order.code() + " the note: " + note;
        if (!isConfirmed(a)) {
            dryRun(() -> {
                postTracking.saveNote(orderId, note);
                return null;
            });
            // The tool replaces: someone else's note must not vanish unseen.
            String current = postTracking.noteOf(orderId);
            return preview(what, current == null || current.equals(note) ? List.of()
                    : List.of((note.isEmpty() ? "The note removed is: " : "It replaces the note saved now: ") + current));
        }
        postTracking.saveNote(orderId, note);
        log.info("MCP set_shipment_note by staff user {} for order {}", user.getId(), orderId);
        Map<String, Object> saved = new LinkedHashMap<>();
        saved.put("orderCode", order.code());
        saved.put("note", note.isEmpty() ? null : note);
        return done("Saved. " + what, saved);
    }

    private Object marketStock(Map<String, Object> a) {
        String color = lower(optionalString(a, "color"));
        String finish = lower(optionalString(a, "finish"));
        String status = lower(optionalString(a, "status"));
        if (color != null && !STOCK_COLORS.containsValue(color)) throw new ToolInputException("Colour must be red, wine, green or beige.");
        if (finish != null && !STOCK_FINISHES.containsValue(finish)) throw new ToolInputException("Finish must be shiny or matte.");
        List<Map<String, Object>> rows = new ArrayList<>();
        Map<String, Integer> counts = new LinkedHashMap<>(Map.of("unpainted", 0, "painted", 0, "sold", 0));
        for (MarketStockService.Ornament o : marketStockService.list()) {
            String c = o.id().isEmpty() ? null : STOCK_COLORS.get(o.id().charAt(0));
            String f = o.id().length() < 2 ? null : STOCK_FINISHES.get(o.id().charAt(1));
            if (color != null && !color.equals(c)) continue;
            if (finish != null && !finish.equals(f)) continue;
            counts.merge(o.status(), 1, Integer::sum);
            if (status != null && !status.equals(o.status())) continue;
            Map<String, Object> row = new LinkedHashMap<>();
            row.put("id", o.id());
            row.put("color", c);
            row.put("finish", f);
            row.put("status", o.status());
            if (o.soldAt() != null) row.put("soldAt", o.soldAt().toString());
            if (o.orderCode() != null) row.put("orderCode", o.orderCode());
            rows.add(row);
        }
        rows.sort(Comparator.comparing(r -> (String) r.get("id")));
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("counts", counts);
        out.put("availableToSell", counts.get("painted"));
        out.put("pieces", rows);
        return out;
    }

    /** The lowest-numbered piece of a colour and finish that nobody has used: unpainted and never photographed. */
    private Object nextFreeStockPiece(Map<String, Object> a) {
        String color = lower(requiredString(a, "color"));
        String finish = lower(requiredString(a, "finish"));
        // The stock id says C for champagne; staff and customers call it beige.
        if ("champagne".equals(color)) color = "beige";
        if (!STOCK_COLORS.containsValue(color)) throw new ToolInputException("Colour must be red, wine, green or beige.");
        if (!STOCK_FINISHES.containsValue(finish)) throw new ToolInputException("Finish must be shiny or matte.");
        String wantedColor = color;
        List<MarketStockService.Ornament> group = marketStockService.list().stream()
                .filter(o -> o.id().length() >= 2 && wantedColor.equals(STOCK_COLORS.get(o.id().charAt(0)))
                        && finish.equals(STOCK_FINISHES.get(o.id().charAt(1))))
                .sorted(Comparator.comparingInt((MarketStockService.Ornament o) -> pieceNumber(o.id())).thenComparing(MarketStockService.Ornament::id))
                .toList();
        List<MarketStockService.Ornament> free = group.stream()
                .filter(o -> "unpainted".equals(o.status()) && !o.hasUploadedPhoto() && !STOCK_WITH_BUNDLED_PHOTO.contains(o.id())).toList();
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("color", color);
        out.put("finish", finish);
        out.put("pieces", group.size());
        out.put("free", free.size());
        if (free.isEmpty()) {
            out.put("message", "No free " + color + " " + finish + " piece: every one is painted, sold or already has a photo. Nothing was changed.");
            return out;
        }
        String id = free.getFirst().id();
        out.put("id", id);
        out.put("stockUrl", siteUrl + "/staff/inventory?ornament=" + id);
        out.put("nextStep", "The owner opens stockUrl in the staff app, taps Add photo and then Mark painted. A photo from this chat cannot be uploaded.");
        return out;
    }

    /** RS07 → 7; an id without a number sorts last. */
    private static int pieceNumber(String id) {
        try {
            return Integer.parseInt(id.substring(2));
        } catch (NumberFormatException e) {
            return Integer.MAX_VALUE;
        }
    }

    private Object markets() {
        List<MarketDayDto> days = marketService.listMarketDays(null);
        List<Map<String, Object>> out = new ArrayList<>();
        for (MarketDto m : marketService.listMarkets()) {
            Map<String, Object> row = json.convertValue(m, LinkedHashMap.class);
            row.put("days", days.stream().filter(d -> m.id().equals(d.marketId()))
                    .map(d -> Map.of("id", d.id(), "date", d.date(), "openHour", d.openHour(), "closeHour", d.closeHour()))
                    .toList());
            out.add(row);
        }
        return out;
    }

    private Object withDate(Map<String, Object> a, Object agendaDay) {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("date", optionalDate(a, "date").toString());
        out.put("day", agendaDay);
        return out;
    }

    // ---- write tools ---------------------------------------------------------------------

    private McpSchema.CallToolResult createMarket(Map<String, Object> a, StaffUser user) {
        String name = requiredString(a, "name");
        LocalDate start = requiredDate(a, "startDate");
        LocalDate finish = requiredDate(a, "finishDate");
        int stall = requiredInt(a, "stall");
        BigDecimal cost = a.get("totalCost") instanceof Number n ? new BigDecimal(n.toString()) : BigDecimal.ZERO;
        if (!(a.get("days") instanceof List<?> rawDays) || rawDays.isEmpty()) throw new ToolInputException("Give at least one opening day.");
        List<SaveMarketDayRequest> days = new ArrayList<>();
        for (Object raw : rawDays) {
            if (!(raw instanceof Map<?, ?> d)) throw new ToolInputException("Each day needs date, openHour and closeHour.");
            @SuppressWarnings("unchecked") Map<String, Object> day = (Map<String, Object>) d;
            days.add(new SaveMarketDayRequest(requiredDate(day, "date"), requiredNumber(day, "openHour"), requiredNumber(day, "closeHour")));
        }
        SaveMarketRequest request = new SaveMarketRequest(null, name, start, finish, cost, stall, days);
        List<String> warnings = precheck(request);

        String summary = "Create market \"" + name + "\", stall " + stall + ", season " + start + " to " + finish
                + ", cost EUR " + cost.toPlainString() + ", days: " + describeDays(days) + ".";
        if (!isConfirmed(a)) return preview(summary, warnings);
        SaveMarketResponse saved = marketService.saveMarket(request);
        log.info("MCP create_market by staff user {}: market {}", user.getId(), saved.market().id());
        return done("Created. " + summary, saved);
    }

    private McpSchema.CallToolResult addMarketDay(Map<String, Object> a, StaffUser user) {
        UUID marketId = uuid(requiredString(a, "marketId"), "marketId");
        LocalDate date = requiredDate(a, "date");
        double open = requiredNumber(a, "openHour");
        double close = requiredNumber(a, "closeHour");
        AddDayPlan plan = planAddDay(marketId, date, open, close);
        List<String> warnings = precheck(plan.request());
        warnings.addAll(0, plan.notes());
        String summary = "Add " + CalendarRules.label(date) + " " + hours(open) + "–" + hours(close) + " to " + plan.market().name()
                + " (stall " + plan.market().stall() + ").";
        if (!isConfirmed(a)) return preview(summary, warnings);
        // Re-read and save under the schedule lock, so a concurrent edit is never overwritten by a stale day list.
        SaveMarketResponse saved = transactions.execute(status -> {
            calendarService.lockSchedule();
            return marketService.saveMarket(planAddDay(marketId, date, open, close).request());
        });
        log.info("MCP add_market_day by staff user {}: market {} day {}", user.getId(), marketId, date);
        return done("Added. " + summary, saved);
    }

    private McpSchema.CallToolResult deleteMarketDay(Map<String, Object> a, StaffUser user) {
        UUID marketId = uuid(requiredString(a, "marketId"), "marketId");
        LocalDate date = requiredDate(a, "date");
        MarketDto market = marketService.listMarkets().stream().filter(m -> m.id().equals(marketId.toString())).findFirst()
                .orElseThrow(() -> new ToolInputException("Market not found. Use list_markets for the id."));
        if (market.startDate() == null || market.finishDate() == null) {
            throw new ToolInputException("Only days of stall markets can be deleted here; home painting days are managed in the app.");
        }
        List<MarketDayDto> days = marketService.listMarketDays(marketId);
        MarketDayDto day = days.stream().filter(d -> LocalDate.parse(d.date()).equals(date)).findFirst()
                .orElseThrow(() -> new ToolInputException(market.name() + " does not open on " + CalendarRules.label(date) + "."));

        String summary = "Delete " + CalendarRules.label(date) + " " + hours(day.openHour()) + "–" + hours(day.closeHour())
                + " from " + market.name() + " (stall " + market.stall() + ").";
        List<String> warnings = new ArrayList<>();
        warnings.add("The app refuses if that day has orders, sales, pickups or painting; nothing is lost in that case.");
        if (days.size() == 1) warnings.add("It is the market's only day: the market stays, with no opening days.");
        if (date.isBefore(LocalDate.now(clock.withZone(zone)))) warnings.add("The day is in the past.");
        if (!isConfirmed(a)) return preview(summary, warnings);

        // Re-resolve the day under the schedule lock, so a concurrent edit cannot change what is deleted.
        transactions.executeWithoutResult(status -> {
            calendarService.lockSchedule();
            MarketDayDto current = marketService.listMarketDays(marketId).stream()
                    .filter(d -> LocalDate.parse(d.date()).equals(date)).findFirst()
                    .orElseThrow(() -> new ToolInputException(market.name() + " does not open on " + CalendarRules.label(date) + "."));
            marketService.deleteMarketDay(UUID.fromString(current.id()));
        });
        log.info("MCP delete_market_day by staff user {}: market {} day {}", user.getId(), marketId, date);
        return McpSchema.CallToolResult.builder().addTextContent("Deleted. " + summary).build();
    }

    private Object salesStats(Map<String, Object> a) {
        LocalDate today = LocalDate.now(clock.withZone(zone));
        String fromText = optionalString(a, "from");
        String toText = optionalString(a, "to");
        LocalDate to = toText == null ? today : parseDate(toText, "to");
        LocalDate from = fromText == null ? to.minusDays(6) : parseDate(fromText, "from");
        if (from.isAfter(to)) throw new ToolInputException("The first day must not be after the last day.");
        if (from.plusDays(400).isBefore(to)) throw new ToolInputException("Choose a range of at most 400 days.");
        @SuppressWarnings("unchecked")
        Map<String, Object> out = json.convertValue(statsService.stats(from, to), LinkedHashMap.class);
        // One row per day would flood the chat; the totals answer the question.
        out.remove("daily");
        return out;
    }

    private Object recentOrders(Map<String, Object> a) {
        LocalDate today = LocalDate.now(clock.withZone(zone));
        String fromText = optionalString(a, "from");
        String toText = optionalString(a, "to");
        LocalDate from = fromText == null ? today.minusDays(1) : parseDate(fromText, "from");
        LocalDate to = toText == null ? today : parseDate(toText, "to");
        if (from.plusDays(400).isBefore(to)) throw new ToolInputException("Choose a range of at most 400 days.");
        var page = orderService.listSales(null, lower(optionalString(a, "source")), from, to, 0, 50, null);
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("from", from.toString());
        out.put("to", to.toString());
        out.put("total", page.totalElements());
        out.put("shown", page.orders().size());
        out.put("orders", page.orders());
        return out;
    }

    private McpSchema.CallToolResult setPaintingHours(Map<String, Object> a, StaffUser user) {
        LocalDate date = optionalDate(a, "date");
        Double open = a.get("openHour") == null ? null : requiredNumber(a, "openHour");
        Double close = a.get("closeHour") == null ? null : requiredNumber(a, "closeHour");
        Object rawOpen = a.get("open");
        if (rawOpen != null && !(rawOpen instanceof Boolean)) throw new ToolInputException("open must be true or false.");
        Boolean openDay = (Boolean) rawOpen;
        if ((open == null) != (close == null)) throw new ToolInputException("Give both openHour and closeHour.");
        if (open == null && openDay == null) throw new ToolInputException("Give the new hours, or open=false to close the day.");
        if (Boolean.FALSE.equals(openDay) && open != null) throw new ToolInputException("Either close the day (open=false) or give new hours, not both.");
        if (open != null && (!quarterHour(open) || !quarterHour(close) || open >= close)) {
            throw new ToolInputException("Use hours from 00:00 to 23:45 in 15-minute steps, with the end after the start (e.g. 10 to 13.5).");
        }
        LocalDate today = LocalDate.now(clock.withZone(zone));
        if (date.isBefore(today)) throw new ToolInputException("That day is in the past.");
        if (date.isAfter(today.plusYears(1))) throw new ToolInputException("Choose a day within the next year.");

        var current = paintingDayService.list(date, date).getFirst();
        List<String> warnings = new ArrayList<>();
        if (open != null) {
            for (var slot : agendaService.getDay(date).slots()) {
                var block = slot.block();
                if (block != null && (block.startHour() < open || block.endHour() > close)) {
                    warnings.add("Order " + (slot.order() == null ? "?" : slot.order().code()) + " is booked " + hours(block.startHour())
                            + "–" + hours(block.endHour()) + ", outside the new hours; it stays booked (move it in the Agenda if needed).");
                }
            }
        }
        if (Boolean.FALSE.equals(openDay) && current.booked() > 0) {
            warnings.add(current.booked() + " painting session(s) are already booked that day; they stay booked.");
        }
        String was = (current.open() ? "open " + hours(current.openHour()) + "–" + hours(current.closeHour()) : "closed")
                + ", max " + current.maxPaintings() + ", " + current.booked() + " booked";
        String becomes = Boolean.FALSE.equals(openDay) ? "closed for painting"
                : (open != null ? hours(open) + "–" + hours(close) : "open with its usual hours");
        String summary = "Painting on " + CalendarRules.label(date) + ": now " + was + " → " + becomes + ".";
        if (!isConfirmed(a)) return preview(summary, warnings);

        var input = new com.artwithgab.awg_tracking.dto.agenda.UpdatePaintingDayRequest();
        if (openDay != null) input.setOpen(openDay);
        else if (open != null) input.setOpen(true);
        if (open != null) {
            input.setOpenHour(open);
            input.setCloseHour(close);
        }
        var saved = paintingDayService.update(date, input);
        log.info("MCP set_painting_hours by staff user {}: {}", user.getId(), date);
        return done("Saved. Painting on " + CalendarRules.label(date) + ": "
                + (saved.open() ? hours(saved.openHour()) + "–" + hours(saved.closeHour()) + ", max " + saved.maxPaintings() : "closed") + ".", saved);
    }

    private McpSchema.CallToolResult setPaintingMarket(Map<String, Object> a, StaffUser user) {
        LocalDate date = optionalDate(a, "date");
        UUID marketId = uuid(requiredString(a, "marketId"), "marketId");
        Object rawMove = a.get("movePickups");
        if (rawMove != null && !(rawMove instanceof Boolean)) throw new ToolInputException("movePickups must be true or false.");
        boolean move = Boolean.TRUE.equals(rawMove);
        if (date.isBefore(LocalDate.now(clock.withZone(zone)))) throw new ToolInputException("That day is in the past.");
        MarketDto market = marketService.listMarkets().stream().filter(m -> m.id().equals(marketId.toString())).findFirst()
                .orElseThrow(() -> new ToolInputException("Market not found. Use list_markets for the id."));
        if (marketService.listMarketDays(marketId).stream().noneMatch(d -> LocalDate.parse(d.date()).equals(date))) {
            throw new ToolInputException(market.name() + " is not open on " + CalendarRules.label(date) + ".");
        }

        String now = agendaService.getDay(date).paintingMarketName();
        var pickups = paintingDayService.pickupsAway(date, marketId);
        List<String> warnings = new ArrayList<>();
        for (var pickup : pickups) {
            String what = "Order " + pickup.orderCode() + " is still to paint, with pickup"
                    + (pickup.pickupHour() == null ? "" : " at " + hours(pickup.pickupHour())) + " at " + pickup.marketName();
            warnings.add(what + (move ? ": the pickup moves to " + market.name() + "; tell the customer."
                    : ": the pickup stays there, so the ornament has to be carried to that market."));
        }
        String summary = "Gaby paints at " + market.name() + " on " + CalendarRules.label(date)
                + " (now: " + (now == null ? "automatic" : now) + ").";
        if (!isConfirmed(a)) return preview(summary, warnings);

        var input = new com.artwithgab.awg_tracking.dto.agenda.UpdatePaintingDayRequest();
        input.setPaintingMarketId(marketId);
        if (move) input.setMovePickups(true);
        var saved = paintingDayService.update(date, input);
        log.info("MCP set_painting_market by staff user {}: {} moved pickups {}", user.getId(), date, move ? pickups.size() : 0);
        return done("Saved. Gaby paints at " + market.name() + " on " + CalendarRules.label(date) + ", "
                + hours(saved.openHour()) + "–" + hours(saved.closeHour())
                + (move && !pickups.isEmpty() ? "; " + pickups.size() + " pickup(s) moved there" : "") + ".", saved);
    }

    // ---- paint sessions and deliveries (owner request 2026-12-01) ------------------------

    private Object lateSessions() {
        List<Map<String, Object>> rows = new ArrayList<>();
        for (AgendaService.SessionView v : agendaService.lateSessions()) {
            Map<String, Object> row = new LinkedHashMap<>();
            row.put("orderCode", v.orderCode());
            row.put("itemId", v.itemId().toString());
            row.put("size", v.size());
            row.put("color", v.color());
            row.put("finish", v.finish());
            row.put("productionStatus", v.productionStatus());
            row.put("paintDate", v.paintDate().toString());
            row.put("startHour", v.startHour());
            row.put("endHour", v.endHour());
            row.put("session", CalendarRules.label(v.paintDate()) + " " + hours(v.startHour()) + "–" + hours(v.endHour()));
            row.put("formComplete", v.formComplete());
            row.put("deliveryKind", v.deliveryKind());
            row.put("deliveryDate", v.handoffDate() == null ? null : v.handoffDate().toString());
            row.put("pickupHour", v.pickupHour());
            row.put("market", v.marketName());
            row.put("delivery", describeDelivery(v));
            rows.add(row);
        }
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("today", LocalDate.now(clock.withZone(zone)).toString());
        out.put("count", rows.size());
        out.put("sessions", rows);
        return out;
    }

    private McpSchema.CallToolResult movePaintSession(Map<String, Object> a, StaffUser user) {
        UUID orderId = UUID.fromString(orderService.getOrderByCode(requiredString(a, "orderCode")).id());
        String itemText = optionalString(a, "itemId");
        LocalDate date = optionalDate(a, "date");
        double start = requiredNumber(a, "startHour");
        Double end = a.get("endHour") == null ? null : requiredNumber(a, "endHour");

        List<AgendaService.SessionView> items = agendaService.sessionsOfOrder(orderId);
        AgendaService.SessionView item;
        if (itemText != null) {
            UUID itemId = uuid(itemText, "itemId");
            item = items.stream().filter(v -> v.itemId().equals(itemId)).findFirst()
                    .orElseThrow(() -> new ToolInputException("That item is not part of this order. Use get_order for the item ids."));
            if (item.paintDate() == null) throw new ToolInputException("That ornament has no paint session.");
        } else {
            List<AgendaService.SessionView> open = items.stream()
                    .filter(v -> v.paintDate() != null && !v.handedOver() && v.productionStatus() != ProductionStatus.FINISHED).toList();
            if (open.isEmpty()) throw new ToolInputException("This order has no paint session still to paint.");
            if (open.size() > 1) {
                throw new ToolInputException("This order has " + open.size() + " ornaments still to paint. Call again with itemId, one of:\n- "
                        + String.join("\n- ", open.stream().map(McpTools::describeCandidate).toList()));
            }
            item = open.getFirst();
        }
        UUID itemId = item.itemId();
        String from = describeSession(item);

        AgendaService.SessionView after;
        try {
            if (!isConfirmed(a)) {
                after = dryRun(() -> {
                    agendaService.moveBlock(itemId, date, start, end);
                    return find(agendaService.sessionsOfOrder(orderId), itemId);
                });
                return preview("Move the paint session of order " + item.orderCode() + " (" + describeOrnament(item) + "): "
                        + from + " → " + describeSession(after) + ". Delivery: " + describeDelivery(after) + ".", List.of());
            }
            agendaService.moveBlock(itemId, date, start, end);
        } catch (ApiException e) {
            // The server's reason, plus what the chat needs to choose the next step.
            String reason = e.getMessage() == null ? "" : e.getMessage().trim();
            throw new ToolInputException(reason + (reason.endsWith(".") ? "" : ".") + " Nothing changed. Current session: " + from + "; delivery: "
                    + describeDelivery(item) + ". To paint after the delivery day, use change_delivery first.");
        }
        after = find(agendaService.sessionsOfOrder(orderId), itemId);
        log.info("MCP move_paint_session by staff user {}: item {}", user.getId(), itemId);
        return done("Moved. Paint session of order " + item.orderCode() + " (" + describeOrnament(item) + "): "
                + from + " → " + describeSession(after) + ". Delivery: " + describeDelivery(after) + ".", sessionJson(after));
    }

    private McpSchema.CallToolResult changeDelivery(Map<String, Object> a, StaffUser user) {
        UUID orderId = UUID.fromString(orderService.getOrderByCode(requiredString(a, "orderCode")).id());
        String itemText = optionalString(a, "itemId");
        String postText = optionalString(a, "postDate");
        String dayText = optionalString(a, "marketDayId");
        if (postText != null && dayText != null) throw new ToolInputException("Give postDate or marketDayId, not both.");
        if (postText == null && dayText == null) throw new ToolInputException("Give postDate (Post) or marketDayId (market pickup).");
        LocalDate postDate = postText == null ? null : parseDate(postText, "postDate");
        UUID marketDayId = dayText == null ? null : uuid(dayText, "marketDayId");
        Double pickupHour = a.get("pickupHour") == null ? null : requiredNumber(a, "pickupHour");
        DeliveryKind target = postDate != null ? DeliveryKind.POST : DeliveryKind.MARKET;

        List<AgendaService.SessionView> items = agendaService.sessionsOfOrder(orderId);
        AgendaService.SessionView item;
        if (itemText != null) {
            UUID itemId = uuid(itemText, "itemId");
            item = items.stream().filter(v -> v.itemId().equals(itemId)).findFirst()
                    .orElseThrow(() -> new ToolInputException("That item is not part of this order. Use get_order for the item ids."));
        } else {
            List<AgendaService.SessionView> open = items.stream()
                    .filter(v -> !v.handedOver() && v.deliveryKind() != DeliveryKind.DELIVERY).toList();
            List<AgendaService.SessionView> same = open.stream().filter(v -> v.deliveryKind() == target).toList();
            List<AgendaService.SessionView> other = open.stream().filter(v -> v.deliveryKind() != target).toList();
            // One Post day per order: any Post ornament stands for the whole parcel.
            boolean wholeParcel = target == DeliveryKind.POST && !same.isEmpty();
            List<AgendaService.SessionView> pool = !same.isEmpty() ? same : other;
            if (pool.isEmpty()) throw new ToolInputException("This order has no ornament whose delivery can change.");
            if (pool.size() > 1 && !wholeParcel) {
                throw new ToolInputException("Several ornaments of this order could change. Call again with itemId, one of:\n- "
                        + String.join("\n- ", pool.stream().map(McpTools::describeCandidate).toList()));
            }
            item = pool.getFirst();
        }
        UUID itemId = item.itemId();
        List<AgendaService.SessionView> parcelBefore = items.stream()
                .filter(v -> !v.handedOver() && (v.itemId().equals(itemId) || (target == DeliveryKind.POST && v.deliveryKind() == DeliveryKind.POST)))
                .toList();
        String was = describeDelivery(item);
        String scope = target == DeliveryKind.POST && parcelBefore.size() > 1
                ? "the Post parcel of order " + item.orderCode() + " (" + parcelBefore.size() + " ornaments)"
                : "order " + item.orderCode() + " (" + describeOrnament(item) + ")";
        String note = "No e-mail is sent to the customer; Track shows the new day.";

        if (!isConfirmed(a)) {
            AgendaService.SessionView after = dryRun(() -> {
                orderService.changeItemHandoff(orderId, itemId, marketDayId, pickupHour, postDate);
                return find(agendaService.sessionsOfOrder(orderId), itemId);
            });
            List<String> warnings = new ArrayList<>();
            if (item.deliveryKind() != after.deliveryKind()) {
                warnings.add("The delivery kind changes; price and Post fee stay as sold.");
                if (after.deliveryKind() == DeliveryKind.POST) warnings.add("Check that the order has a shipping address (get_customer_contact).");
            }
            return preview("Delivery of " + scope + ": " + was + " → " + describeDelivery(after) + ". " + note, warnings);
        }
        orderService.changeItemHandoff(orderId, itemId, marketDayId, pickupHour, postDate);
        AgendaService.SessionView after = find(agendaService.sessionsOfOrder(orderId), itemId);
        log.info("MCP change_delivery by staff user {}: item {}", user.getId(), itemId);
        return done("Saved. Delivery of " + scope + ": " + was + " → " + describeDelivery(after) + ". " + note, sessionJson(after));
    }

    /** Runs a write and rolls it back, so a preview applies every server rule without leaving a change. */
    private <T> T dryRun(java.util.function.Supplier<T> body) {
        return transactions.execute(status -> {
            status.setRollbackOnly();
            return body.get();
        });
    }

    private static AgendaService.SessionView find(List<AgendaService.SessionView> items, UUID itemId) {
        return items.stream().filter(v -> v.itemId().equals(itemId)).findFirst()
                .orElseThrow(() -> new ToolInputException("The ornament is no longer part of an active order."));
    }

    private static Map<String, Object> sessionJson(AgendaService.SessionView v) {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("orderCode", v.orderCode());
        out.put("itemId", v.itemId().toString());
        out.put("paintDate", v.paintDate() == null ? null : v.paintDate().toString());
        out.put("startHour", v.startHour());
        out.put("endHour", v.endHour());
        out.put("deliveryKind", v.deliveryKind());
        out.put("deliveryDate", v.handoffDate() == null ? null : v.handoffDate().toString());
        out.put("pickupHour", v.pickupHour());
        out.put("market", v.marketName());
        out.put("arrivalFrom", v.arrivalFrom() == null ? null : v.arrivalFrom().toString());
        out.put("arrivalTo", v.arrivalTo() == null ? null : v.arrivalTo().toString());
        return out;
    }

    private static String describeOrnament(AgendaService.SessionView v) {
        List<String> parts = new ArrayList<>();
        if (v.kind() == ItemKind.GENERIC) parts.add("finished piece");
        if (v.size() != null) parts.add(v.size().name().toLowerCase(Locale.ROOT));
        if (v.color() != null) parts.add(v.color().name().toLowerCase(Locale.ROOT));
        if (v.finish() != null) parts.add(v.finish().name().toLowerCase(Locale.ROOT));
        return parts.isEmpty() ? "ornament" : String.join(" ", parts);
    }

    private static String describeSession(AgendaService.SessionView v) {
        if (v.paintDate() == null) return "no session";
        return CalendarRules.label(v.paintDate()) + " " + hours(v.startHour()) + "–" + hours(v.endHour());
    }

    private static String describeCandidate(AgendaService.SessionView v) {
        return v.itemId() + ": " + describeOrnament(v) + ", session " + describeSession(v)
                + " (" + v.productionStatus().name().toLowerCase(Locale.ROOT) + "), delivery " + describeDelivery(v);
    }

    private static String describeDelivery(AgendaService.SessionView v) {
        if (v.handoffDate() == null) return "none";
        String day = CalendarRules.label(v.handoffDate());
        return switch (v.deliveryKind()) {
            case MARKET -> "Market pickup " + day + (v.pickupHour() == null ? "" : " " + hours(v.pickupHour()))
                    + (v.marketName() == null ? "" : " at " + v.marketName());
            case POST -> "Post " + day + (v.arrivalFrom() == null ? ""
                    : ", arrives " + CalendarRules.label(v.arrivalFrom()) + "–" + CalendarRules.label(v.arrivalTo()));
            case DELIVERY -> "Vienna delivery " + day;
        };
    }

    private static boolean quarterHour(double hour) {
        return Double.isFinite(hour) && hour >= 0 && hour < 24 && hour * 4 == Math.rint(hour * 4);
    }

    private McpSchema.CallToolResult recordStockSale(Map<String, Object> a, StaffUser user) {
        String ornamentId = requiredString(a, "ornamentId").toUpperCase(Locale.ROOT);
        String marketText = optionalString(a, "marketId");
        String method = lower(requiredString(a, "paymentMethod"));
        if (!method.equals("cash") && !method.equals("card")) throw new ToolInputException("paymentMethod must be cash or card.");
        var piece = marketStockService.list().stream().filter(o -> o.id().equals(ornamentId)).findFirst()
                .orElseThrow(() -> new ToolInputException("There is no piece " + ornamentId + ". Use list_market_stock."));
        if (!"painted".equals(piece.status())) {
            throw new ToolInputException(ornamentId + " is " + piece.status() + ("sold".equals(piece.status()) && piece.orderCode() != null
                    ? " (order " + piece.orderCode() + ")" : "") + ", so it cannot be sold now.");
        }
        LocalDate today = LocalDate.now(clock.withZone(zone));
        MarketDto market;
        MarketDayDto day;
        if (marketText != null) {
            UUID given = uuid(marketText, "marketId");
            market = marketService.listMarkets().stream().filter(m -> m.id().equals(given.toString())).findFirst()
                    .orElseThrow(() -> new ToolInputException("Market not found. Use list_markets for the id."));
            String name = market.name();
            day = marketService.listMarketDays(given).stream().filter(d -> LocalDate.parse(d.date()).equals(today)).findFirst()
                    .orElseThrow(() -> new ToolInputException(name + " is not open today, so the sale cannot be recorded there."));
            if (market.startDate() == null) throw new ToolInputException("Sales are recorded at a market stall, not at home.");
        } else {
            // The server does not know where the owner is standing ("I'm at" is kept on each device):
            // the stall is only certain when one is open today.
            List<Map.Entry<MarketDto, MarketDayDto>> open = new ArrayList<>();
            for (MarketDto m : marketService.listMarkets()) {
                if (m.startDate() == null) continue;
                marketService.listMarketDays(UUID.fromString(m.id())).stream().filter(d -> LocalDate.parse(d.date()).equals(today))
                        .findFirst().ifPresent(d -> open.add(Map.entry(m, d)));
            }
            if (open.isEmpty()) throw new ToolInputException("No market stall is open today, so the sale cannot be recorded. Nothing was saved.");
            if (open.size() > 1) {
                throw new ToolInputException(open.size() + " stalls are open today: " + String.join("; ", open.stream()
                        .map(e -> e.getKey().name() + " (marketId " + e.getKey().id() + ")").toList())
                        + ". Ask the owner at which one it was sold and call again with that marketId. Nothing was saved.");
            }
            market = open.getFirst().getKey();
            day = open.getFirst().getValue();
        }
        UUID marketId = UUID.fromString(market.id());

        BigDecimal listPrice = pricingService.current().finishedPrice();
        BigDecimal charged = soldFor(a, listPrice);
        String c = STOCK_COLORS.getOrDefault(ornamentId.charAt(0), "?");
        String f = ornamentId.length() > 1 ? STOCK_FINISHES.getOrDefault(ornamentId.charAt(1), "?") : "?";
        String summary = "Sell " + ornamentId + " (" + c + ", " + f + ") at " + market.name() + " today, paid in full by "
                + method + ", handed over now.";
        String price = charged == null ? "EUR " + listPrice.toPlainString()
                : "EUR " + charged.toPlainString() + " (list price EUR " + listPrice.toPlainString() + ", discount EUR "
                + listPrice.subtract(charged).toPlainString() + ")";
        if (!isConfirmed(a)) {
            return preview(summary + " Price: " + price + ".",
                    List.of("This records a payment; it can only be undone in the staff app (cancel the order)."));
        }

        UUID dayId = UUID.fromString(day.id());
        var item = new com.artwithgab.awg_tracking.dto.order.CreateSaleItemRequest(
                com.artwithgab.awg_tracking.enums.ItemKind.GENERIC, false, null, null, null, null, null, null,
                com.artwithgab.awg_tracking.enums.DeliveryKind.MARKET, marketId, dayId, null, null, ornamentId);
        // A price below the list price is the order's charged total: the difference is kept as its discount.
        var request = new com.artwithgab.awg_tracking.dto.order.CreateSaleRequest(null, null, null, null, List.of(item), dayId, charged);
        // All or nothing: never a sale without its payment, or a payment without the handover.
        OrderDto sold = transactions.execute(status -> {
            // No idempotency key: a retry finds the piece already sold (the service refuses MARKET_STOCK_SOLD),
            // and a fixed key would wrongly return a cancelled earlier sale of the same piece.
            OrderDto created = orderService.createSale(request, null).order();
            // Collect-and-hand-over in one call: paid in full at the server price, one owner notification.
            orderService.setHandedOver(UUID.fromString(created.id()), true, null, null,
                    "cash".equals(method) ? com.artwithgab.awg_tracking.enums.PaymentMethod.CASH : com.artwithgab.awg_tracking.enums.PaymentMethod.CARD);
            return orderService.getOrder(UUID.fromString(created.id()));
        });
        log.info("MCP record_stock_sale by staff user {}: {} order {}", user.getId(), ornamentId, sold.id());
        return done("Sold. " + ornamentId + " · order " + sold.code() + " · EUR " + sold.total().toPlainString() + " paid by " + method
                + " at " + market.name() + (charged == null ? "" : " (list price EUR " + listPrice.toPlainString() + ")") + ".", sold);
    }

    /** The price actually charged, when it is below the list price; null keeps the list price. Never above it. */
    private static BigDecimal soldFor(Map<String, Object> a, BigDecimal listPrice) {
        if (a.get("soldFor") == null) return null;
        // The tool schema already refuses anything that is not a number.
        BigDecimal value = BigDecimal.valueOf(requiredNumber(a, "soldFor"));
        if (value.signum() <= 0) {
            throw new ToolInputException("soldFor must be more than 0. Leave it out to charge the list price of EUR " + listPrice.toPlainString() + ".");
        }
        if (value.stripTrailingZeros().scale() > 2) throw new ToolInputException("soldFor has at most two decimals, e.g. 29.50.");
        BigDecimal charged = value.setScale(2, java.math.RoundingMode.UNNECESSARY);
        if (charged.compareTo(listPrice) > 0) {
            throw new ToolInputException("soldFor (EUR " + charged.toPlainString() + ") is above the list price of EUR " + listPrice.toPlainString()
                    + ". A sale is never recorded above the list price. Nothing was saved.");
        }
        return charged.compareTo(listPrice) == 0 ? null : charged;
    }

    private record AddDayPlan(MarketDto market, SaveMarketRequest request, List<String> notes) {}

    /** The market's current days plus the new one, widening the season to include it. */
    private AddDayPlan planAddDay(UUID marketId, LocalDate date, double open, double close) {
        MarketDto market = marketService.listMarkets().stream().filter(m -> m.id().equals(marketId.toString())).findFirst()
                .orElseThrow(() -> new ToolInputException("Market not found. Use list_markets for the id."));
        if (market.startDate() == null || market.finishDate() == null) throw new ToolInputException("Only stall markets can get extra days.");

        List<SaveMarketDayRequest> days = new ArrayList<>();
        for (MarketDayDto d : marketService.listMarketDays(marketId)) {
            LocalDate existing = LocalDate.parse(d.date());
            if (existing.equals(date)) throw new ToolInputException(market.name() + " already opens on " + CalendarRules.label(date) + ".");
            days.add(new SaveMarketDayRequest(existing, d.openHour(), d.closeHour()));
        }
        days.add(new SaveMarketDayRequest(date, open, close));
        days.sort(Comparator.comparing(SaveMarketDayRequest::date));

        LocalDate start = LocalDate.parse(market.startDate());
        LocalDate finish = LocalDate.parse(market.finishDate());
        List<String> notes = new ArrayList<>();
        if (date.isBefore(start)) {
            notes.add("The season start moves from " + start + " to " + date + ".");
            start = date;
        }
        if (date.isAfter(finish)) {
            notes.add("The season end moves from " + finish + " to " + date + ".");
            finish = date;
        }
        return new AddDayPlan(market, new SaveMarketRequest(marketId, market.name(), start, finish, market.totalCost(), market.stall(), days), notes);
    }

    /**
     * Cheap checks for the preview so the owner hears about obvious mistakes before confirming.
     * The service re-checks everything (including booked orders) when the write runs.
     */
    private List<String> precheck(SaveMarketRequest r) {
        List<String> problems = new ArrayList<>();
        if (r.finishDate().isBefore(r.startDate())) problems.add("Season end must be on or after the start.");
        if (r.startDate().plusDays(MAX_SEASON_DAYS).isBefore(r.finishDate())) {
            // Also keeps the day-by-day checks below bounded.
            throw new ToolInputException("A season can last at most " + MAX_SEASON_DAYS + " days.");
        }
        if (r.stall() == null || r.stall() < 1) problems.add("Stall number must be 1 or more.");
        if (r.totalCost() != null && r.totalCost().signum() < 0) problems.add("Season cost must be zero or more.");
        Set<LocalDate> allowed = new HashSet<>(CalendarRules.marketPickupDates(r.startDate(), r.finishDate()));
        Set<LocalDate> seen = new HashSet<>();
        for (SaveMarketDayRequest d : r.days()) {
            String label = CalendarRules.label(d.date());
            if (!seen.add(d.date())) problems.add(label + " is listed twice.");
            if (!allowed.contains(d.date())) problems.add(label + " is not a Friday, Saturday or Sunday in this season; the app will probably reject it.");
            if (!(d.closeHour() > d.openHour()) || d.openHour() < 0 || d.closeHour() >= 24) problems.add(label + ": close must be after open.");
        }
        if (r.days().stream().anyMatch(d -> d.date().isBefore(LocalDate.now(clock.withZone(zone))))) {
            problems.add("At least one day is in the past.");
        }
        return problems;
    }

    // ---- tool plumbing -------------------------------------------------------------------

    private SyncToolSpecification contact(String name, String title, String description, Map<String, Object> inputSchema) {
        McpSchema.Tool tool = McpSchema.Tool.builder().name(name).title(title).description(description)
                .inputSchema(inputSchema)
                .annotations(new McpSchema.ToolAnnotations(title, true, false, true, false, null))
                .build();
        return new SyncToolSpecification(tool, (ctx, req) -> run(name, () -> {
            Map<String, Object> a = args(req);
            OrderDto order = orderService.getOrderByCode(requiredString(a, "code"));
            var bundle = orderService.getOrderBundle(UUID.fromString(order.id()));
            Map<String, Object> out = new LinkedHashMap<>();
            out.put("orderCode", order.code());
            out.put("customer", bundle.customer());
            out.put("shippingAddresses", bundle.items().stream()
                    .map(i -> i.delivery() == null ? null : i.delivery().address())
                    .filter(java.util.Objects::nonNull).distinct().toList());
            log.info("MCP get_customer_contact by staff user {} for order {}", currentStaff().getId(), order.id());
            return McpSchema.CallToolResult.builder().addTextContent(toJson(out, false)).build();
        }));
    }

    private SyncToolSpecification read(String name, String title, String description, Map<String, Object> inputSchema,
                                       Function<Map<String, Object>, Object> handler) {
        McpSchema.Tool tool = McpSchema.Tool.builder().name(name).title(title).description(description)
                .inputSchema(inputSchema)
                .annotations(new McpSchema.ToolAnnotations(title, true, false, true, false, null))
                .build();
        return new SyncToolSpecification(tool, (ctx, req) -> run(name, () -> {
            Object result = handler.apply(args(req));
            return McpSchema.CallToolResult.builder().addTextContent(toJson(result)).build();
        }));
    }

    @FunctionalInterface
    private interface WriteHandler {
        McpSchema.CallToolResult apply(Map<String, Object> args, StaffUser user);
    }

    private SyncToolSpecification destructive(String name, String title, String description, Map<String, Object> inputSchema,
                                              WriteHandler handler) {
        McpSchema.Tool tool = McpSchema.Tool.builder().name(name).title(title).description(description)
                .inputSchema(inputSchema)
                .annotations(new McpSchema.ToolAnnotations(title, false, true, true, false, null))
                .build();
        return new SyncToolSpecification(tool, (ctx, req) -> run(name, () -> handler.apply(args(req), currentStaff())));
    }

    private SyncToolSpecification write(String name, String title, String description, Map<String, Object> inputSchema,
                                        WriteHandler handler) {
        McpSchema.Tool tool = McpSchema.Tool.builder().name(name).title(title).description(description)
                .inputSchema(inputSchema)
                .annotations(new McpSchema.ToolAnnotations(title, false, false, false, false, null))
                .build();
        return new SyncToolSpecification(tool, (ctx, req) -> run(name, () -> handler.apply(args(req), currentStaff())));
    }

    /** Business and input errors go back to the model as tool errors; anything else is logged and hidden. */
    private McpSchema.CallToolResult run(String name, java.util.function.Supplier<McpSchema.CallToolResult> body) {
        try {
            return body.get();
        } catch (ApiException | ToolInputException e) {
            return error(e.getMessage());
        } catch (RuntimeException e) {
            log.warn("MCP tool {} failed: {}", name, e.getClass().getSimpleName());
            return error("Something went wrong in the AWG server. Try again or use the staff app.");
        }
    }

    private static StaffUser currentStaff() {
        var auth = SecurityContextHolder.getContext().getAuthentication();
        if (auth == null || !(auth.getPrincipal() instanceof StaffUser user)) {
            // The security chain already requires a staff token; this guards against misconfiguration.
            throw new ToolInputException("Sign in again.");
        }
        return user;
    }

    private McpSchema.CallToolResult preview(String summary, List<String> warnings) {
        StringBuilder text = new StringBuilder("PREVIEW — nothing was saved.\n").append(summary);
        if (!warnings.isEmpty()) text.append("\nCheck before confirming:\n- ").append(String.join("\n- ", warnings));
        text.append("\nAsk the owner to confirm, then call this tool again with the same arguments and confirm=true.");
        return McpSchema.CallToolResult.builder().addTextContent(text.toString()).build();
    }

    private McpSchema.CallToolResult done(String summary, Object saved) {
        return McpSchema.CallToolResult.builder().addTextContent(summary).addTextContent(toJson(saved)).build();
    }

    private static McpSchema.CallToolResult error(String message) {
        return McpSchema.CallToolResult.builder().addTextContent(message).isError(true).build();
    }

    private String toJson(Object value) {
        return toJson(value, true);
    }

    private String toJson(Object value, boolean hideContact) {
        JsonNode tree = json.valueToTree(value);
        prune(tree, HIDDEN_FIELDS);
        if (hideContact) prune(tree, CONTACT_FIELDS);
        return json.writeValueAsString(tree);
    }

    private static void prune(JsonNode node, Set<String> hidden) {
        if (node instanceof ObjectNode object) {
            object.remove(hidden);
            object.forEach(child -> prune(child, hidden));
        } else if (node != null && node.isArray()) {
            node.forEach(child -> prune(child, hidden));
        }
    }

    private static Map<String, Object> args(McpSchema.CallToolRequest req) {
        return req.arguments() == null ? Map.of() : req.arguments();
    }

    private static boolean isConfirmed(Map<String, Object> a) {
        return Boolean.TRUE.equals(a.get("confirm"));
    }

    private static String describeDays(List<SaveMarketDayRequest> days) {
        return String.join(", ", days.stream()
                .sorted(Comparator.comparing(SaveMarketDayRequest::date))
                .map(d -> CalendarRules.label(d.date()) + " " + hours(d.openHour()) + "–" + hours(d.closeHour())).toList());
    }

    private static String hours(double h) {
        int minutes = (int) Math.round(h * 60);
        return String.format(Locale.ROOT, "%02d:%02d", minutes / 60, minutes % 60);
    }

    // ---- argument parsing ----------------------------------------------------------------

    private static String optionalString(Map<String, Object> a, String key) {
        Object v = a.get(key);
        if (v == null) return null;
        String s = v.toString().trim();
        if (s.length() > 200) throw new ToolInputException(key + " is too long.");
        return s.isEmpty() ? null : s;
    }

    private static String requiredString(Map<String, Object> a, String key) {
        String s = optionalString(a, key);
        if (s == null) throw new ToolInputException(key + " is required.");
        return s;
    }

    private static String lower(String s) {
        return s == null ? null : s.toLowerCase(Locale.ROOT);
    }

    private LocalDate optionalDate(Map<String, Object> a, String key) {
        String s = optionalString(a, key);
        return s == null ? LocalDate.now(clock.withZone(zone)) : parseDate(s, key);
    }

    private static LocalDate requiredDate(Map<String, Object> a, String key) {
        return parseDate(requiredString(a, key), key);
    }

    private static LocalDate parseDate(String s, String key) {
        try {
            return LocalDate.parse(s);
        } catch (DateTimeParseException e) {
            throw new ToolInputException(key + " must be a date like 2026-12-06.");
        }
    }

    private static double requiredNumber(Map<String, Object> a, String key) {
        if (a.get(key) instanceof Number n && Double.isFinite(n.doubleValue())) return n.doubleValue();
        throw new ToolInputException(key + " must be a number.");
    }

    private static int requiredInt(Map<String, Object> a, String key) {
        double d = requiredNumber(a, key);
        if (d != Math.rint(d)) throw new ToolInputException(key + " must be a whole number.");
        return (int) d;
    }

    private static UUID uuid(String s, String key) {
        try {
            return UUID.fromString(s);
        } catch (IllegalArgumentException e) {
            throw new ToolInputException(key + " is not a valid id.");
        }
    }

    // ---- JSON schema helpers -------------------------------------------------------------

    private static Map<String, Object> schema(Map<String, Object> properties, List<String> required) {
        Map<String, Object> s = new LinkedHashMap<>();
        s.put("type", "object");
        s.put("properties", properties);
        s.put("required", required);
        s.put("additionalProperties", false);
        return s;
    }

    private static Map<String, Object> str(String description) {
        return Map.of("type", "string", "description", description);
    }

    private static Map<String, Object> confirmSchema() {
        return Map.of("type", "boolean", "description", "true only after the owner approved the preview");
    }

    private static Map<String, Object> dayItemSchema() {
        return schema(Map.of(
                "date", str("YYYY-MM-DD"),
                "openHour", Map.of("type", "number"),
                "closeHour", Map.of("type", "number")), List.of("date", "openHour", "closeHour"));
    }

    /** Bad tool arguments; the message is shown to the model. */
    static class ToolInputException extends RuntimeException {
        ToolInputException(String message) {
            super(message);
        }
    }
}
