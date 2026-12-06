package com.artwithgab.awg_tracking;

import com.jayway.jsonpath.JsonPath;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.test.context.TestPropertySource;
import org.springframework.web.util.UriComponentsBuilder;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** record_stock_sale on a market Saturday (Sat 28 Nov 2026, demo stall open 12:00–19:00). */
@TestPropertySource(properties = {
        "awg.test.clock=2026-11-28T12:00:00Z",
        "awg.mcp.enabled=true",
        "awg.mcp.public-url=https://awg.test",
        "awg.mcp.allowed-redirect-uris=https://claude.ai/api/mcp/auth_callback",
        "awg.mcp.allowed-emails=gaby@artwithgab.com",
        // Own in-memory database: a second Spring context must not recreate the schema the shared "awg" tests use.
        "spring.datasource.url=jdbc:h2:mem:awgMcpStock;MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE;DEFAULT_NULL_ORDERING=HIGH;DB_CLOSE_DELAY=-1"
})
@org.springframework.test.context.event.RecordApplicationEvents
class McpStockSaleApiTests extends ApiTestSupport {
    @org.springframework.beans.factory.annotation.Autowired
    private org.springframework.test.context.event.ApplicationEvents events;

    private static final String CALLBACK = "https://claude.ai/api/mcp/auth_callback";
    private static final String VERIFIER = "stock-sale-verifier-0123456789-abcdefghijklmnopqrstuvwxyz";

    @Test
    void stockSaleIsPreviewedThenSoldPaidAndHandedOver() throws Exception {
        String app = login();
        String token = connect();
        String piece = readyMarketPiece();
        String marketId = stallOpenToday(app);

        Map<String, Object> args = new LinkedHashMap<>(Map.of("ornamentId", piece, "marketId", marketId, "paymentMethod", "cash"));
        String preview = tool(token, "record_stock_sale", args, false);
        assertThat(preview).startsWith("PREVIEW").contains(piece).contains("cash").contains("Price: EUR 35.00");
        assertThat(stockStatus(app, piece)).isEqualTo("painted");

        args.put("confirm", true);
        String sold = tool(token, "record_stock_sale", args, false);
        assertThat(sold).startsWith("Sold.").contains(piece).contains("paid by cash");
        String code = sold.replaceAll("(?s).*order (\\w+).*", "$1");

        var order = mvc.perform(get("/api/orders").param("code", code).header("Authorization", bearer(app)))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        assertThat((String) JsonPath.read(order, "$.paymentState")).isEqualTo("paid");
        assertThat((String) JsonPath.read(order, "$.paymentMethod")).isEqualTo("cash");
        assertThat((Boolean) JsonPath.read(order, "$.handedOver")).isTrue();
        assertThat(((Number) JsonPath.read(order, "$.amountPaid")).doubleValue())
                .isEqualTo(((Number) JsonPath.read(order, "$.total")).doubleValue());
        assertThat(stockStatus(app, piece)).isEqualTo("sold");
        // Collect-and-hand-over in one call: one "handed over" notice, no separate payment notice.
        var kinds = events.stream(com.artwithgab.awg_tracking.service.OrderNotification.class).map(n -> n.kind()).toList();
        assertThat(kinds).containsOnlyOnce(com.artwithgab.awg_tracking.service.OrderNotification.Kind.HANDED_OVER)
                .doesNotContain(com.artwithgab.awg_tracking.service.OrderNotification.Kind.PAYMENT_CHANGED);

        // A retry (lost response) cannot sell the same piece twice.
        String again = tool(token, "record_stock_sale", args, true);
        assertThat(again).contains("is sold");
    }

    @Test
    void stockSaleNeedsAPaintedPieceAMarketOpenTodayAndCashOrCard() throws Exception {
        String app = login();
        String token = connect();
        String piece = readyMarketPiece();
        String marketId = stallOpenToday(app);

        assertThat(tool(token, "record_stock_sale", Map.of("ornamentId", piece, "marketId", marketId, "paymentMethod", "voucher", "confirm", true), true))
                .contains("cash or card");
        assertThat(tool(token, "record_stock_sale", Map.of("ornamentId", "ZZ99", "marketId", marketId, "paymentMethod", "card", "confirm", true), true))
                .contains("There is no piece");

        String other = JsonPath.read(tool(token, "create_market", Map.of("name", "Elsewhere", "startDate", "2026-12-04",
                "finishDate", "2026-12-06", "stall", 3, "confirm", true,
                "days", List.of(Map.of("date", "2026-12-05", "openHour", 11, "closeHour", 19))), false)
                .replaceFirst("(?s)^[^\\n{]*", ""), "$.market.id");
        assertThat(tool(token, "record_stock_sale", Map.of("ornamentId", piece, "marketId", other, "paymentMethod", "card", "confirm", true), true))
                .contains("is not open today");
        assertThat(stockStatus(app, piece)).isEqualTo("painted");
    }

    /** "I sold RS07 for 30, card": no stall named, one open today, a price below the list price. */
    @Test
    void withoutAMarketTheOnlyStallOpenTodayIsUsedAndTheChargedPriceIsWhatWasPaid() throws Exception {
        String app = login();
        String token = connect();
        String piece = readyMarketPiece();
        String stall = stallName(app);

        Map<String, Object> args = new LinkedHashMap<>(Map.of("ornamentId", piece, "paymentMethod", "card", "soldFor", 30));
        String preview = tool(token, "record_stock_sale", args, false);
        assertThat(preview).startsWith("PREVIEW").contains("at " + stall + " today")
                .contains("Price: EUR 30.00 (list price EUR 35.00, discount EUR 5.00)");
        assertThat(stockStatus(app, piece)).isEqualTo("painted");

        args.put("confirm", true);
        String sold = tool(token, "record_stock_sale", args, false);
        assertThat(sold).startsWith("Sold.").contains("EUR 30.00 paid by card at " + stall).contains("list price EUR 35.00");
        String code = sold.replaceAll("(?s).*order (\\w+).*", "$1");
        var order = mvc.perform(get("/api/orders").param("code", code).header("Authorization", bearer(app)))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        assertThat(((Number) JsonPath.read(order, "$.total")).doubleValue()).isEqualTo(30.0);
        assertThat(((Number) JsonPath.read(order, "$.discount")).doubleValue()).isEqualTo(5.0);
        assertThat(((Number) JsonPath.read(order, "$.amountPaid")).doubleValue()).isEqualTo(30.0);
        assertThat((String) JsonPath.read(order, "$.paymentState")).isEqualTo("paid");
        assertThat((String) JsonPath.read(order, "$.paymentMethod")).isEqualTo("card");
        assertThat((Boolean) JsonPath.read(order, "$.handedOver")).isTrue();
        assertThat(stockStatus(app, piece)).isEqualTo("sold");
    }

    @Test
    void theChargedPriceIsANumberNeverAboveTheListPriceNorZero() throws Exception {
        String app = login();
        String token = connect();
        String piece = readyMarketPiece();

        assertThat(tool(token, "record_stock_sale", Map.of("ornamentId", piece, "paymentMethod", "cash", "soldFor", 40, "confirm", true), true))
                .contains("above the list price of EUR 35.00").contains("Nothing was saved");
        assertThat(tool(token, "record_stock_sale", Map.of("ornamentId", piece, "paymentMethod", "cash", "soldFor", 0, "confirm", true), true))
                .contains("more than 0");
        assertThat(tool(token, "record_stock_sale", Map.of("ornamentId", piece, "paymentMethod", "cash", "soldFor", 29.999, "confirm", true), true))
                .contains("two decimals");
        // An amount written as text never reaches the sale: the tool's schema asks for a number.
        assertThat(tool(token, "record_stock_sale", Map.of("ornamentId", piece, "paymentMethod", "cash", "soldFor", "29,50 €", "confirm", true), true))
                .contains("soldFor").contains("number expected");
        assertThat(stockStatus(app, piece)).isEqualTo("painted");

        assertThat(tool(token, "record_stock_sale", Map.of("ornamentId", piece, "paymentMethod", "cash", "soldFor", 29.5), false))
                .contains("Price: EUR 29.50 (list price EUR 35.00, discount EUR 5.50)");
        // The list price is not a discount.
        assertThat(tool(token, "record_stock_sale", Map.of("ornamentId", piece, "paymentMethod", "cash", "soldFor", 35), false))
                .contains("Price: EUR 35.00.").doesNotContain("discount");
        assertThat(stockStatus(app, piece)).isEqualTo("painted");
    }

    /** The server does not know where the owner stands: with two stalls open it asks, it never guesses. */
    @Test
    void withTwoStallsOpenTodayTheSaleAsksWhichOne() throws Exception {
        String app = login();
        String token = connect();
        String piece = readyMarketPiece();
        String first = stallName(app);
        String other = JsonPath.read(tool(token, "create_market", Map.of("name", "Second Stall", "startDate", SAT,
                "finishDate", SAT, "stall", 7, "confirm", true,
                "days", List.of(Map.of("date", SAT, "openHour", 11, "closeHour", 19))), false)
                .replaceFirst("(?s)^[^\\n{]*", ""), "$.market.id");

        String asked = tool(token, "record_stock_sale", Map.of("ornamentId", piece, "paymentMethod", "cash", "confirm", true), true);
        assertThat(asked).contains("2 stalls are open today").contains(first).contains("Second Stall (marketId " + other + ")")
                .contains("Nothing was saved");
        assertThat(stockStatus(app, piece)).isEqualTo("painted");

        assertThat(tool(token, "record_stock_sale", Map.of("ornamentId", piece, "marketId", other, "paymentMethod", "cash"), false))
                .startsWith("PREVIEW").contains("at Second Stall today");
    }

    /** "Add this one to matte green": the lowest number that is unpainted and never had a photo. */
    @Test
    void theNextFreePieceIsTheLowestNumberThatWasNeverUsed() throws Exception {
        String token = connect();
        stockPiece("GM01", "painted", false);
        stockPiece("GM02", "unpainted", true);
        stockPiece("GM10", "unpainted", false);
        stockPiece("GM03", "unpainted", false);
        stockPiece("GM04", "sold", false);
        stockPiece("GS01", "unpainted", false);

        String next = tool(token, "next_free_stock_piece", Map.of("color", "Green", "finish", "matte"), false);
        assertThat((String) JsonPath.read(next, "$.id")).isEqualTo("GM03");
        assertThat((Integer) JsonPath.read(next, "$.free")).isEqualTo(2);
        assertThat((Integer) JsonPath.read(next, "$.pieces")).isEqualTo(5);
        assertThat((String) JsonPath.read(next, "$.stockUrl")).endsWith("/staff/inventory?ornament=GM03");

        // GS01 is one of the ten pieces whose photo ships with the app: set back to unpainted, it is still not free.
        stockPiece("GS02", "unpainted", false);
        String shiny = tool(token, "next_free_stock_piece", Map.of("color", "green", "finish", "shiny"), false);
        assertThat((String) JsonPath.read(shiny, "$.id")).isEqualTo("GS02");
        assertThat((Integer) JsonPath.read(shiny, "$.free")).isEqualTo(1);

        // Nothing free: it says so and names no piece.
        stockPiece("WS01", "painted", false);
        String none = tool(token, "next_free_stock_piece", Map.of("color", "wine", "finish", "shiny"), false);
        assertThat((Integer) JsonPath.read(none, "$.free")).isZero();
        assertThat(none).contains("No free wine shiny piece").doesNotContain("stockUrl");

        assertThat(tool(token, "next_free_stock_piece", Map.of("color", "purple", "finish", "shiny"), true)).contains("Colour must be");
        // The stock id says champagne; staff say beige.
        assertThat((Integer) JsonPath.read(tool(token, "next_free_stock_piece", Map.of("color", "champagne", "finish", "matte"), false), "$.pieces")).isZero();
    }

    private void stockPiece(String id, String status, boolean photo) {
        var ornament = new com.artwithgab.awg_tracking.model.MarketOrnament();
        ornament.setId(id);
        ornament.setStatus(status);
        if (photo) ornament.setPhoto(TestImages.jpeg());
        if ("sold".equals(status)) ornament.setSoldAt(java.time.Instant.parse("2026-11-27T15:00:00Z"));
        marketStock.saveAndFlush(ornament);
    }

    private String stallName(String app) throws Exception {
        String agenda = mvc.perform(get("/api/agenda/days/" + SAT).header("Authorization", bearer(app)))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        return JsonPath.read(agenda, "$.market.name");
    }

    private String stallOpenToday(String app) throws Exception {
        String agenda = mvc.perform(get("/api/agenda/days/" + SAT).header("Authorization", bearer(app)))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        return JsonPath.read(agenda, "$.market.id");
    }

    private String stockStatus(String app, String piece) throws Exception {
        String list = mvc.perform(get("/api/market-stock").header("Authorization", bearer(app)))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        List<String> statuses = JsonPath.read(list, "$[?(@.id=='" + piece + "')].status");
        return statuses.getFirst();
    }

    /** Returns the text blocks of a tool call joined, asserting whether it is an error. */
    private String tool(String token, String name, Map<String, Object> args, boolean expectError) throws Exception {
        String res = mvc.perform(post("/mcp").header("Authorization", bearer(token)).contentType(MediaType.APPLICATION_JSON)
                        .accept(MediaType.APPLICATION_JSON, MediaType.TEXT_EVENT_STREAM)
                        .content(json(Map.of("jsonrpc", "2.0", "id", 1, "method", "tools/call",
                                "params", Map.of("name", name, "arguments", args)))))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString(StandardCharsets.UTF_8);
        Boolean isError = JsonPath.read(res, "$.result.isError");
        assertThat(Boolean.TRUE.equals(isError)).as(res).isEqualTo(expectError);
        List<String> texts = JsonPath.read(res, "$.result.content[*].text");
        return String.join("\n", texts);
    }

    private String connect() throws Exception {
        String register = mvc.perform(withIp(post("/oauth/register")).contentType(MediaType.APPLICATION_JSON)
                        .content(json(Map.of("redirect_uris", List.of(CALLBACK)))))
                .andExpect(status().isCreated()).andReturn().getResponse().getContentAsString();
        String clientId = JsonPath.read(register, "$.client_id");
        String challenge = Base64.getUrlEncoder().withoutPadding()
                .encodeToString(MessageDigest.getInstance("SHA-256").digest(VERIFIER.getBytes(StandardCharsets.US_ASCII)));
        String location = mvc.perform(withIp(post("/oauth/authorize")).contentType(MediaType.APPLICATION_FORM_URLENCODED)
                        .param("response_type", "code").param("client_id", clientId).param("redirect_uri", CALLBACK)
                        .param("code_challenge", challenge).param("code_challenge_method", "S256")
                        .param("resource", "https://awg.test/mcp").param("email", "gaby@artwithgab.com").param("password", PASSWORD))
                .andExpect(status().isFound()).andReturn().getResponse().getHeader("Location");
        String code = UriComponentsBuilder.fromUriString(location).build().getQueryParams().getFirst("code");
        String token = mvc.perform(withIp(post("/oauth/token")).contentType(MediaType.APPLICATION_FORM_URLENCODED)
                        .param("grant_type", "authorization_code").param("code", code).param("client_id", clientId)
                        .param("redirect_uri", CALLBACK).param("code_verifier", VERIFIER).param("resource", "https://awg.test/mcp"))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        return JsonPath.read(token, "$.access_token");
    }
}
