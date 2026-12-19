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
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * Connector tools for packing and shipping (owner, 18 Dec 2026): list_shipments, set_tracking_number (e.g. numbers read
 * from a Post receipt) and find_painted_ornament ("whose is the dog called Lola?"). Committed like McpRescheduleApiTests.
 */
@Transactional(propagation = Propagation.NOT_SUPPORTED)
@TestPropertySource(properties = {
        "awg.mcp.enabled=true",
        "awg.mcp.public-url=https://awg.test",
        "awg.mcp.allowed-redirect-uris=https://claude.ai/api/mcp/auth_callback",
        "awg.mcp.allowed-emails=gaby@artwithgab.com",
        "awg.post-tracking.enabled=false",
        // Tuesday 1 Dec 2026, 09:00 in Vienna.
        "awg.test.clock=2026-12-01T08:00:00Z",
        "spring.datasource.url=jdbc:h2:mem:awgMcpShipments;MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE;DEFAULT_NULL_ORDERING=HIGH;DB_CLOSE_DELAY=-1"
})
class McpShipmentApiTests extends ApiTestSupport {
    private static final String CALLBACK = "https://claude.ai/api/mcp/auth_callback";
    private static final String VERIFIER = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXkverifier";
    private static final Map<String, String> LINZ = Map.of("line1", "Hauptplatz 1", "postalCode", "4020", "city", "Linz");
    private static final String TODAY = "2026-12-01";
    private static final String NUMBER = "1801213003485420122010";
    private static int rpcId = 1;

    @Autowired
    private OrderItemRepository itemRepository;
    @Autowired
    private JdbcTemplate jdbc;

    @BeforeEach
    void refillBases() {
        jdbc.update("update inventory set quantity = 50");
    }

    @AfterEach
    void cancelEverything() {
        jdbc.update("update orders set status = 'CANCELLED'");
    }

    /** A paid Post order whose only ornament is painted, with the pet's name and the name on the back. */
    private String paintedPost(String app, String pet, String back, double start) throws Exception {
        String order = saleOk(app, customPost(TODAY, start));
        String itemId = JsonPath.read(bundle(app, order), "$.items[0].id");
        edit(itemId, i -> {
            i.setProductionStatus(ProductionStatus.FINISHED);
            i.setPetName(pet);
            i.setNameInOrnament(back);
        });
        jdbc.update("update orders set payment_state = 'PAID', amount_paid = total where id = ?", UUID.fromString(order));
        return order;
    }

    @Test
    void aReceiptNumberShipsTheParcelAfterAPreviewAndIsNeverReused() throws Exception {
        String app = login();
        String token = mcpToken();
        String order = paintedPost(app, "Lola", "LOLA", 10.0);
        String code = code(app, order);
        String other = code(app, paintedPost(app, "Rex", "REX", 11.0));

        String list = toolText(token, "list_shipments", Map.of());
        assertThat(JsonPath.<List<String>>read(list, "$.toShip[*].code")).contains(code, other);
        assertThat(JsonPath.<List<String>>read(list, "$.toShip[*].city")).contains("4020 Linz");
        assertThat(list).doesNotContain("Hauptplatz");

        String preview = toolText(token, "set_tracking_number", Map.of("orderCode", code, "trackingNumber", "1801 2130 0348 5420 122010"));
        assertThat(preview).startsWith("PREVIEW").contains("handed to Post", NUMBER, "on its way", "4020 Linz");
        assertThat(JsonPath.<Boolean>read(bundle(app, order), "$.order.handedOver")).isFalse();

        String saved = toolText(token, "set_tracking_number", Map.of("orderCode", code, "trackingNumber", NUMBER, "confirm", true));
        assertThat(saved).startsWith("Saved.");
        assertThat(JsonPath.<Boolean>read(bundle(app, order), "$.order.handedOver")).isTrue();
        assertThat(JsonPath.<String>read(bundle(app, order), "$.order.trackingNumber")).isEqualTo(NUMBER);

        // Two orders can travel in one parcel: allowed, but flagged.
        assertThat(toolText(token, "set_tracking_number", Map.of("orderCode", other, "trackingNumber", NUMBER)))
                .startsWith("PREVIEW").contains("Order " + code + " already has this number");
        // Already gone: the tool says what really happens with the customer's e-mail.
        assertThat(toolText(token, "set_tracking_number", Map.of("orderCode", code, "trackingNumber", "1801213003485430121034")))
                .contains("already marked handed to Post", "no e-mail on file", "replaces the number saved now: " + NUMBER);
        assertThat(toolText(token, "set_tracking_number", Map.of("orderCode", code, "trackingNumber", NUMBER.toLowerCase())))
                .contains("the number already saved", "no e-mail is sent");

        // A note for anything special, after a preview.
        assertThat(toolText(token, "set_shipment_note", Map.of("orderCode", code, "note", "Neighbour took it"))).startsWith("PREVIEW");
        assertThat(JsonPath.<List<String>>read(toolText(token, "list_shipments", Map.of()), "$.sent[*].note")).containsOnlyNulls();
        assertThat(toolText(token, "set_shipment_note", Map.of("orderCode", code, "note", "Neighbour took it", "confirm", true))).startsWith("Saved.");
        assertThat(JsonPath.<List<String>>read(toolText(token, "list_shipments", Map.of()), "$.sent[*].note")).containsExactly("Neighbour took it");
        assertThat(toolError(token, "set_shipment_note", Map.of("orderCode", code, "note", "x".repeat(301)))).contains("under 300");
        // Replacing shows what is lost; a parcel still at home takes no note.
        assertThat(toolText(token, "set_shipment_note", Map.of("orderCode", code, "note", "Customer called")))
                .startsWith("PREVIEW").contains("It replaces the note saved now: Neighbour took it");
        assertThat(toolText(token, "set_shipment_note", Map.of("orderCode", code, "note", ""))).contains("The note removed is: Neighbour took it");
        assertThat(toolError(token, "set_shipment_note", Map.of("orderCode", other, "note", "x"))).contains("has not left yet");
        assertThat(JsonPath.<List<String>>read(toolText(token, "list_shipments", Map.of()), "$.sent[*].code")).containsExactly(code);
        // A parcel that left carries the street and the phone for staff; the connector never does.
        String sentList = toolText(token, "list_shipments", Map.of());
        assertThat(sentList).contains("4020 Linz", "postDown").doesNotContain("Hauptplatz", "\"phone\"", "\"address\"");
        // Fields added for the staff Deliveries page (photo, pets, payment, arrival, e-mails) never reach the connector.
        assertThat(JsonPath.<Map<String, Object>>read(sentList, "$").keySet())
                .containsExactly("today", "lateToShip", "lastCheckedAt", "postDown", "toShip", "sent", "delivered");
        assertThat(JsonPath.<Map<String, Object>>read(sentList, "$.sent[0]").keySet()).containsExactly("orderId", "code", "customerName",
                "ornaments", "city", "sentOn", "trackingNumber", "trackingUrl", "statusKey", "status", "statusDetail", "statusPlace",
                "statusAt", "checkedAt", "deliveredAt", "delivery", "attention", "reason", "mail", "mailAt", "note");
        String detail = toolText(token, "get_order", Map.of("code", code));
        assertThat(JsonPath.<Map<String, Object>>read(detail, "$").keySet()).doesNotContain("parcel");
        assertThat(detail).doesNotContain("petNames", "photoUrl", "toShipRows");
    }

    @Test
    void deliveredByHandAfterAPreviewOnlyForAParcelAtHome() throws Exception {
        String app = login();
        String token = mcpToken();
        String home = paintedPost(app, "Lola", "LOLA", 10.0);
        String homeCode = code(app, home);
        // A preview changes nothing.
        assertThat(toolText(token, "set_delivered_by_hand", Map.of("orderCode", homeCode))).startsWith("PREVIEW").contains("no e-mail is sent");
        assertThat(JsonPath.<Boolean>read(bundle(app, home), "$.order.handedOver")).isFalse();
        assertThat(toolText(token, "set_delivered_by_hand", Map.of("orderCode", homeCode, "confirm", true))).startsWith("Saved.");
        assertThat(JsonPath.<List<String>>read(toolText(token, "list_shipments", Map.of()), "$.delivered[*].code")).contains(homeCode);
        assertThat(JsonPath.<Boolean>read(bundle(app, home), "$.order.handedOver")).isTrue();

        // Owner, 2026-12-19: never to Post without a number, so no parcel leaves without one. With a Post number: refused.
        String left = paintedPost(app, "Milo", "MILO", 11.0);
        mvc.perform(patch("/api/orders/" + left + "/handed-over").header("Authorization", bearer(app))
                .contentType(MediaType.APPLICATION_JSON).content(json(Map.of("handedOver", true)))).andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("POST_NUMBER_REQUIRED"));
        String posted = paintedPost(app, "Rex", "REX", 12.0);
        assertThat(toolText(token, "set_tracking_number", Map.of("orderCode", code(app, posted), "trackingNumber", NUMBER, "confirm", true))).startsWith("Saved.");
        assertThat(toolError(token, "set_delivered_by_hand", Map.of("orderCode", code(app, posted), "confirm", true))).contains("tracking number");
    }

    @Test
    void anUnpaintedParcelCannotBeShipped() throws Exception {
        String app = login();
        String token = mcpToken();
        String order = paintedPost(app, "Lola", "LOLA", 10.0);
        String itemId = JsonPath.read(bundle(app, order), "$.items[0].id");
        edit(itemId, i -> i.setProductionStatus(ProductionStatus.IN_PROGRESS));
        assertThat(toolError(token, "set_tracking_number", Map.of("orderCode", code(app, order), "trackingNumber", NUMBER)))
                .contains("Finish all ornaments");
        assertThat(toolError(token, "set_tracking_number", Map.of("orderCode", code(app, order), "trackingNumber", "12&3")))
                .contains("8–40 letters or digits");

        edit(itemId, i -> i.setProductionStatus(ProductionStatus.FINISHED));
        jdbc.update("update orders set online_payment_review = true where id = ?", UUID.fromString(order));
        assertThat(toolError(token, "set_tracking_number", Map.of("orderCode", code(app, order), "trackingNumber", NUMBER)))
                .contains("payment still to check");
    }

    @Test
    void findsAPaintedOrnamentByPetNameIgnoringAccentsAndByColour() throws Exception {
        String app = login();
        String token = mcpToken();
        String lola = code(app, paintedPost(app, "Lóla", "LOLA", 10.0));
        String rex = code(app, paintedPost(app, "Rex", "REX", 11.0));

        String found = toolText(token, "find_painted_ornament", Map.of("text", "lola"));
        assertThat(JsonPath.<List<String>>read(found, "$.ornaments[*].orderCode")).containsExactly(lola);
        assertThat(JsonPath.<String>read(found, "$.ornaments[0].delivery")).isEqualTo("post");
        assertThat(JsonPath.<String>read(found, "$.ornaments[0].place")).isEqualTo("4020 Linz");
        assertThat(JsonPath.<Integer>read(found, "$.ornaments[0].parcelSize")).isEqualTo(1);

        assertThat(JsonPath.<List<String>>read(toolText(token, "find_painted_ornament", Map.of("color", "red", "finish", "shiny")), "$.ornaments[*].orderCode"))
                .contains(lola, rex);
        assertThat(JsonPath.<Integer>read(toolText(token, "find_painted_ornament", Map.of("text", "Bello")), "$.count")).isZero();
        assertThat(toolError(token, "find_painted_ornament", Map.of())).contains("Give a pet or back name");
    }

    private Map<String, Object> customPost(String date, double start) {
        var item = customItem(false, date, start, start + 1, "post", null, null);
        item.put("address", LINZ);
        return item;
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
