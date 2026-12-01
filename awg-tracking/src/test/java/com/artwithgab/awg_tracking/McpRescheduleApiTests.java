package com.artwithgab.awg_tracking;

import com.artwithgab.awg_tracking.enums.ProductionStatus;
import com.artwithgab.awg_tracking.model.OrderItem;
import com.artwithgab.awg_tracking.repository.OrderItemRepository;
import com.jayway.jsonpath.JsonPath;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.util.UriComponentsBuilder;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.function.Consumer;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * Connector tools to re-plan late work (owner, 1 Dec 2026): list_late_sessions, move_paint_session and
 * change_delivery. Runs without a test transaction so a preview really is rolled back and every confirmed
 * change really is committed; orders are cancelled after each test.
 */
@Transactional(propagation = Propagation.NOT_SUPPORTED)
@TestPropertySource(properties = {
        "awg.mcp.enabled=true",
        "awg.mcp.public-url=https://awg.test",
        "awg.mcp.allowed-redirect-uris=https://claude.ai/api/mcp/auth_callback",
        "awg.mcp.allowed-emails=gaby@artwithgab.com",
        // Tuesday 1 Dec 2026, 09:00 in Vienna.
        "awg.test.clock=2026-12-01T08:00:00Z",
        // Own in-memory database: a second Spring context must not recreate the schema the shared "awg" tests use.
        "spring.datasource.url=jdbc:h2:mem:awgMcpReschedule;MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE;DEFAULT_NULL_ORDERING=HIGH;DB_CLOSE_DELAY=-1"
})
class McpRescheduleApiTests extends ApiTestSupport {
    private static final String CALLBACK = "https://claude.ai/api/mcp/auth_callback";
    private static final String VERIFIER = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXkverifier";
    private static final Map<String, String> LINZ = Map.of("line1", "Hauptplatz 1", "postalCode", "4020", "city", "Linz");
    private static final String TODAY = "2026-12-01";
    private static final String TOMORROW = "2026-12-02";
    private static int rpcId = 1;

    @Autowired
    private OrderItemRepository itemRepository;
    @Autowired
    private JdbcTemplate jdbc;

    @BeforeEach
    void refillBases() {
        jdbc.update("update inventory set quantity = 50");
    }

    /** Committed sales are not rolled back: cancel them so the next test starts with a free calendar. */
    @AfterEach
    void cancelEverything() {
        jdbc.update("update orders set status = 'CANCELLED'");
    }

    // ---- the owner's scenario ----------------------------------------------------------------

    @Test
    void lateParcelIsSentTomorrowAndBothSessionsArePaintedToday() throws Exception {
        String app = login();
        String token = mcpToken();
        String order = saleOk(app, customPost("2026-12-02", 10.0), customPost("2026-12-03", 10.0));
        String code = code(app, order);
        List<String> items = JsonPath.read(bundle(app, order), "$.items[*].id");
        // Gaby could not paint them: both sessions stayed on Thursday and the parcel was due on Friday.
        for (int n = 0; n < 2; n++) {
            int hour = 10 + n;
            edit(items.get(n), i -> {
                i.setPaintStart(LocalDateTime.parse("2026-11-26T" + hour + ":00"));
                i.setPaintEnd(LocalDateTime.parse("2026-11-26T" + (hour + 1) + ":00"));
                i.setHandoffDate(LocalDate.parse("2026-11-27"));
                i.setArrivalFrom(LocalDate.parse("2026-12-01"));
                i.setArrivalTo(LocalDate.parse("2026-12-02"));
            });
        }

        String late = toolText(token, "list_late_sessions", Map.of());
        assertThat((List<String>) JsonPath.read(late, "$.sessions[?(@.orderCode=='" + code + "')].itemId"))
                .containsExactlyInAnyOrderElementsOf(items);
        assertThat(late).doesNotContain("Hauptplatz").doesNotContain("\"email\"");

        // Two ornaments still to paint: the chat must pick one.
        String ambiguous = toolError(token, "move_paint_session", Map.of("orderCode", code, "date", TODAY, "startHour", 10));
        assertThat(ambiguous).contains("itemId").contains(items.get(0)).contains(items.get(1)).contains("Thu 26 Nov 10:00–11:00");

        // Painting today is after the Post day: refused with the server's reason, nothing changes.
        String refused = toolError(token, "move_paint_session",
                Map.of("orderCode", code, "itemId", items.get(0), "date", TODAY, "startHour", 10, "confirm", true));
        assertThat(refused).contains("Painting must stay before pickup").contains("change_delivery");
        assertThat(stored(items.get(0)).getPaintStart()).isEqualTo(LocalDateTime.parse("2026-11-26T10:00"));

        // 1. The parcel goes tomorrow (a Wednesday, not a collection day).
        Map<String, Object> delivery = new LinkedHashMap<>(Map.of("orderCode", code, "postDate", TOMORROW));
        String preview = toolText(token, "change_delivery", delivery);
        assertThat(preview).startsWith("PREVIEW").contains("Post parcel").contains("2 ornaments")
                .contains("Post Fri 27 Nov, arrives Tue 1 Dec–Wed 2 Dec → Post Wed 2 Dec, arrives Fri 4 Dec–Mon 7 Dec")
                .contains("No e-mail is sent to the customer; Track shows the new day.");
        assertThat(stored(items.get(0)).getHandoffDate()).isEqualTo(LocalDate.parse("2026-11-27"));
        delivery.put("confirm", true);
        assertThat(toolText(token, "change_delivery", delivery)).startsWith("Saved.");
        for (String item : items) assertThat(stored(item).getHandoffDate()).isEqualTo(LocalDate.parse(TOMORROW));

        // 2. Both sessions are painted today, the day before the parcel leaves.
        Map<String, Object> move = new LinkedHashMap<>(Map.of("orderCode", code, "itemId", items.get(0), "date", TODAY, "startHour", 10));
        String movePreview = toolText(token, "move_paint_session", move);
        assertThat(movePreview).startsWith("PREVIEW").contains("Thu 26 Nov 10:00–11:00 → Tue 1 Dec 10:00–11:00")
                .contains("Delivery: Post Wed 2 Dec");
        assertThat(stored(items.get(0)).getPaintStart()).isEqualTo(LocalDateTime.parse("2026-11-26T10:00"));
        move.put("confirm", true);
        assertThat(toolText(token, "move_paint_session", move)).startsWith("Moved.");
        assertThat(toolText(token, "move_paint_session",
                Map.of("orderCode", code, "itemId", items.get(1), "date", TODAY, "startHour", 11, "endHour", 12.5, "confirm", true)))
                .startsWith("Moved.").contains("Tue 1 Dec 11:00–12:30");
        assertThat(stored(items.get(0)).getPaintStart()).isEqualTo(LocalDateTime.parse("2026-12-01T10:00"));
        assertThat(stored(items.get(1)).getPaintEnd()).isEqualTo(LocalDateTime.parse("2026-12-01T12:30"));

        assertThat(toolText(token, "list_late_sessions", Map.of())).doesNotContain(code);
    }

    @Test
    void aSingleUnpaintedOrnamentNeedsNoItemIdAndAnOverlapIsRefused() throws Exception {
        String app = login();
        String token = mcpToken();
        String first = saleOk(app, customItem(false, "2026-12-02", 10.0, 11.0, "market", dayId(app, "2026-12-05"), 14.0));
        String second = saleOk(app, customItem(false, "2026-12-02", 11.0, 12.0, "market", dayId(app, "2026-12-05"), 15.0));

        String overlap = toolError(token, "move_paint_session", Map.of("orderCode", code(app, second), "date", "2026-12-02", "startHour", 10.5));
        assertThat(overlap).contains("overlaps");
        String preview = toolText(token, "move_paint_session", Map.of("orderCode", code(app, first), "date", "2026-12-03", "startHour", 12));
        assertThat(preview).startsWith("PREVIEW").contains("Wed 2 Dec 10:00–11:00 → Thu 3 Dec 12:00–13:00")
                .contains("Market pickup Sat 5 Dec 14:00");
        assertThat(stored(JsonPath.read(bundle(app, first), "$.items[0].id")).getPaintStart())
                .isEqualTo(LocalDateTime.parse("2026-12-02T10:00"));
    }

    // ---- switching the delivery kind ----------------------------------------------------------

    @Test
    void aPickupSwitchesToPostOnlyAfterConfirm() throws Exception {
        String app = login();
        String token = mcpToken();
        String order = saleOk(app, customItem(false, "2026-12-02", 10.0, 11.0, "market", dayId(app, "2026-12-05"), 14.0));
        String code = code(app, order);
        String item = JsonPath.read(bundle(app, order), "$.items[0].id");

        Map<String, Object> args = new LinkedHashMap<>(Map.of("orderCode", code, "postDate", "2026-12-03"));
        String preview = toolText(token, "change_delivery", args);
        assertThat(preview).startsWith("PREVIEW")
                .contains("Market pickup Sat 5 Dec 14:00 at Rathausplatz → Post Thu 3 Dec, arrives Mon 7 Dec–Wed 9 Dec")
                .contains("The delivery kind changes");
        assertThat(stored(item).getDeliveryKind().name()).isEqualTo("MARKET");

        args.put("confirm", true);
        assertThat(toolText(token, "change_delivery", args)).startsWith("Saved.");
        OrderItem saved = stored(item);
        assertThat(saved.getDeliveryKind().name()).isEqualTo("POST");
        assertThat(saved.getPickUpTime()).isNull();
        assertThat(saved.getHandoffDate()).isEqualTo(LocalDate.parse("2026-12-03"));

        // And back to a pickup, with the market day id the connector gets from list_markets.
        assertThat(toolText(token, "change_delivery", Map.of("orderCode", code, "marketDayId", dayId(app, "2026-12-06"),
                "pickupHour", 16, "confirm", true))).startsWith("Saved.").contains("Post Thu 3 Dec").contains("Market pickup Sun 6 Dec 16:00");
        assertThat(stored(item).getArrivalFrom()).isNull();

        String both = toolError(token, "change_delivery", Map.of("orderCode", code, "postDate", "2026-12-03", "marketDayId", dayId(app, "2026-12-06")));
        assertThat(both).contains("not both");
        String saturday = toolError(token, "change_delivery", Map.of("orderCode", code, "postDate", "2026-12-05", "confirm", true));
        assertThat(saturday).contains("The Post does not take parcels on that day.");
    }

    @Test
    void severalPickupsNeedAnItemId() throws Exception {
        String app = login();
        String token = mcpToken();
        String sat = dayId(app, "2026-12-05");
        String order = saleOk(app, customItem(false, "2026-12-02", 10.0, 11.0, "market", sat, 14.0),
                customItem(false, "2026-12-02", 11.0, 12.0, "market", sat, 14.0));
        List<String> items = JsonPath.read(bundle(app, order), "$.items[*].id");
        String error = toolError(token, "change_delivery", Map.of("orderCode", code(app, order), "marketDayId", dayId(app, "2026-12-06"), "pickupHour", 15));
        assertThat(error).contains("itemId").contains(items.get(0)).contains(items.get(1));
    }

    // ---- list_late_sessions rule ---------------------------------------------------------------

    @Test
    void lateSessionsFollowTheAgendaRule() throws Exception {
        String app = login();
        String token = mcpToken();
        String sat = dayId(app, "2026-12-05");
        Map<String, String> cases = new LinkedHashMap<>();
        for (String name : List.of("pastDay", "todayInProgress", "todayEnded", "todayAhead", "pastFinished", "pastHandedOver", "pastCancelled")) {
            int n = cases.size();
            String order = saleOk(app, customItem(false, "2026-12-04", 12.0 + n, 13.0 + n, "market", sat, 14.0));
            cases.put(name, order);
        }
        setSession(cases.get("pastDay"), "2026-11-30T10:00", "2026-11-30T11:00", ProductionStatus.NOT_STARTED, false);
        setSession(cases.get("todayInProgress"), "2026-12-01T07:00", "2026-12-01T08:00", ProductionStatus.IN_PROGRESS, false);
        setSession(cases.get("todayEnded"), "2026-12-01T07:30", "2026-12-01T08:45", ProductionStatus.NOT_STARTED, false);
        setSession(cases.get("todayAhead"), "2026-12-01T08:30", "2026-12-01T09:30", ProductionStatus.NOT_STARTED, false);
        setSession(cases.get("pastFinished"), "2026-11-30T11:00", "2026-11-30T12:00", ProductionStatus.FINISHED, false);
        setSession(cases.get("pastHandedOver"), "2026-11-30T12:00", "2026-11-30T13:00", ProductionStatus.NOT_STARTED, true);
        setSession(cases.get("pastCancelled"), "2026-11-30T09:00", "2026-11-30T10:00", ProductionStatus.NOT_STARTED, false);
        mvc.perform(post("/api/orders/" + cases.get("pastCancelled") + "/cancel").header("Authorization", bearer(app)))
                .andExpect(status().isNoContent());

        String late = toolText(token, "list_late_sessions", Map.of());
        List<String> codes = JsonPath.read(late, "$.sessions[*].orderCode");
        assertThat(codes).containsExactly(code(app, cases.get("pastDay")), code(app, cases.get("todayEnded")));
        assertThat((String) JsonPath.read(late, "$.sessions[0].session")).isEqualTo("Mon 30 Nov 10:00–11:00");
        assertThat((Boolean) JsonPath.read(late, "$.sessions[0].formComplete")).isFalse();
        assertThat((String) JsonPath.read(late, "$.sessions[0].deliveryKind")).isEqualTo("market");
        assertThat((Double) JsonPath.read(late, "$.sessions[0].pickupHour")).isEqualTo(14.0);
    }

    // ---- helpers ---------------------------------------------------------------------------

    private Map<String, Object> customPost(String date, double start) {
        var item = customItem(false, date, start, start + 1, "post", null, null);
        item.put("address", LINZ);
        return item;
    }

    private void setSession(String orderId, String start, String end, ProductionStatus status, boolean handedOver) throws Exception {
        String itemId = JsonPath.read(bundle(login(), orderId), "$.items[0].id");
        edit(itemId, i -> {
            i.setPaintStart(LocalDateTime.parse(start));
            i.setPaintEnd(LocalDateTime.parse(end));
            i.setProductionStatus(status);
            i.setHandedOver(handedOver);
        });
    }

    private OrderItem stored(String itemId) {
        return itemRepository.findById(UUID.fromString(itemId)).orElseThrow();
    }

    private void edit(String itemId, Consumer<OrderItem> change) {
        OrderItem item = stored(itemId);
        change.accept(item);
        itemRepository.saveAndFlush(item);
    }

    private String bundle(String app, String orderId) throws Exception {
        return mvc.perform(get("/api/orders/" + orderId + "/bundle").header("Authorization", bearer(app)))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
    }

    private String code(String app, String orderId) throws Exception {
        return JsonPath.read(bundle(app, orderId), "$.order.code");
    }

    private String mcpToken() throws Exception {
        MvcResult reg = mvc.perform(withIp(post("/oauth/register")).contentType(MediaType.APPLICATION_JSON)
                        .content(json(Map.of("client_name", "Claude", "redirect_uris", List.of(CALLBACK)))))
                .andExpect(status().isCreated()).andReturn();
        String clientId = read(reg, "$.client_id");
        var form = new org.springframework.util.LinkedMultiValueMap<String, String>();
        form.add("response_type", "code");
        form.add("client_id", clientId);
        form.add("redirect_uri", CALLBACK);
        form.add("state", "s");
        form.add("code_challenge", challenge());
        form.add("code_challenge_method", "S256");
        form.add("resource", "https://awg.test/mcp");
        form.add("email", "gaby@artwithgab.com");
        form.add("password", PASSWORD);
        String location = mvc.perform(withIp(post("/oauth/authorize")).contentType(MediaType.APPLICATION_FORM_URLENCODED).params(form))
                .andExpect(status().isFound()).andReturn().getResponse().getHeader("Location");
        String code = UriComponentsBuilder.fromUriString(location).build().getQueryParams().getFirst("code");
        MvcResult token = mvc.perform(withIp(post("/oauth/token")).contentType(MediaType.APPLICATION_FORM_URLENCODED)
                        .param("grant_type", "authorization_code").param("code", code).param("client_id", clientId)
                        .param("redirect_uri", CALLBACK).param("code_verifier", VERIFIER).param("resource", "https://awg.test/mcp"))
                .andExpect(status().isOk()).andReturn();
        return read(token, "$.access_token");
    }

    private static String challenge() throws Exception {
        byte[] digest = MessageDigest.getInstance("SHA-256").digest(VERIFIER.getBytes(StandardCharsets.US_ASCII));
        return Base64.getUrlEncoder().withoutPadding().encodeToString(digest);
    }

    private String call(String token, String tool, Map<String, Object> args) throws Exception {
        String body = json(Map.of("jsonrpc", "2.0", "id", rpcId++, "method", "tools/call", "params", Map.of("name", tool, "arguments", args)));
        return mvc.perform(post("/mcp").header("Authorization", bearer(token)).contentType(MediaType.APPLICATION_JSON)
                        .accept(MediaType.APPLICATION_JSON, MediaType.TEXT_EVENT_STREAM).content(body))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString(StandardCharsets.UTF_8);
    }

    /** Calls a tool that must succeed and returns its first text block. */
    private String toolText(String token, String tool, Map<String, Object> args) throws Exception {
        String res = call(token, tool, args);
        if (Boolean.TRUE.equals(JsonPath.read(res, "$.result.isError"))) throw new AssertionError(tool + " failed: " + res);
        return JsonPath.read(res, "$.result.content[0].text");
    }

    /** Calls a tool that must fail and returns its message. */
    private String toolError(String token, String tool, Map<String, Object> args) throws Exception {
        String res = call(token, tool, args);
        assertThat((Boolean) JsonPath.read(res, "$.result.isError")).as(res).isTrue();
        return JsonPath.read(res, "$.result.content[0].text");
    }
}
