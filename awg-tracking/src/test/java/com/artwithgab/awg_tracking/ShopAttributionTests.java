package com.artwithgab.awg_tracking;

import com.artwithgab.awg_tracking.dto.common.AttributionDto;
import com.artwithgab.awg_tracking.dto.stats.StatsDto;
import com.artwithgab.awg_tracking.enums.OrderSource;
import com.artwithgab.awg_tracking.model.Order;
import com.artwithgab.awg_tracking.payment.StripeClient;
import com.artwithgab.awg_tracking.repository.OrderRepository;
import com.artwithgab.awg_tracking.service.StatsService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.MediaType;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MvcResult;

import java.math.BigDecimal;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicInteger;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.multipart;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

/**
 * Where a web order came from (owner, 2026-12-15): the shop sends the UTM tags of the link the customer arrived with,
 * the referring host and the first page. The server keeps only cleaned, short labels and staff see them on the order
 * and in Statistics.
 */
@TestPropertySource(properties = {
        "awg.shop.enabled=true",
        "spring.datasource.url=jdbc:h2:mem:awgShopAttribution;MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE;DEFAULT_NULL_ORDERING=HIGH;DB_CLOSE_DELAY=-1"
})
class ShopAttributionTests extends ApiTestSupport {
    private static final byte[] JPEG = TestImages.jpeg();
    private static final AtomicInteger SESSION = new AtomicInteger();

    @MockitoBean
    StripeClient stripe;
    @Autowired
    OrderRepository orders;

    @BeforeEach
    void stripeOk() {
        when(stripe.isConfigured()).thenReturn(true);
        when(stripe.createCheckoutSession(anyString(), anyString(), anyString(), anyList(), any()))
                .thenAnswer(call -> {
                    String id = "cs_test_attribution_" + SESSION.incrementAndGet();
                    return new StripeClient.Session(id, "https://checkout.stripe.test/" + id);
                });
        when(stripe.expireOrReconcile(anyString())).thenReturn("expired");
    }

    private String arrivalTo() throws Exception {
        MvcResult quote = mvc.perform(withIp(post("/api/shop/shipping-quote")).contentType(MediaType.APPLICATION_JSON)
                .content(json(Map.of("items", List.of(Map.of("kind", "custom", "withName", false)))))).andReturn();
        return read(quote, "$.arrivalTo");
    }

    private MvcResult lastCheckout;

    private Order checkout(Map<String, Object> attribution, String email) throws Exception {
        var req = multipart("/api/shop/checkout");
        Map<String, Object> item = Map.of("kind", "custom", "size", "big", "withName", false,
                "color", "red", "finish", "shiny", "photos", List.of(Map.of("id", "p0", "name", "luna.jpg")));
        req.file(new MockMultipartFile("photo-p0", "luna.jpg", "image/jpeg", JPEG));
        Map<String, Object> payload = new HashMap<>(Map.of("customerName", "Eva Gruber", "email", email, "phone", "+43 1 234",
                "acceptTerms", true, "items", List.of(item)));
        payload.put("address", Map.of("line1", "Hauptplatz 1", "city", "Linz", "postalCode", "4020"));
        payload.put("expectedArrivalTo", arrivalTo());
        payload.put("preorder", false);
        if (attribution != null) payload.put("attribution", attribution);
        req.file(new MockMultipartFile("payload", "", "application/json", json(payload).getBytes()));
        MvcResult res = mvc.perform(withIp(req)).andReturn();
        assertThat(res.getResponse().getStatus()).as(res.getResponse().getContentAsString()).isEqualTo(200);
        lastCheckout = res;
        return orders.findByCodeIgnoreCase(read(res, "$.orderCode")).orElseThrow();
    }

    @Test
    void theOrderKeepsWhereTheCustomerCameFromAndStaffSeeIt() throws Exception {
        Order order = checkout(Map.of("source", "instagram", "medium", "paid_social", "campaign", "preorder-2027",
                "content", "reel-luna", "referrerHost", "l.instagram.com", "landingPath", "/buy"), "eva1@example.com");

        assertThat(order.getUtmSource()).isEqualTo("instagram");
        assertThat(order.getUtmMedium()).isEqualTo("paid_social");
        assertThat(order.getUtmCampaign()).isEqualTo("preorder-2027");
        assertThat(order.getUtmContent()).isEqualTo("reel-luna");
        assertThat(order.getUtmTerm()).isNull();
        assertThat(order.getReferrerHost()).isEqualTo("l.instagram.com");
        assertThat(order.getLandingPath()).isEqualTo("/buy");

        MvcResult staff = mvc.perform(get("/api/orders/" + order.getId()).header("Authorization", bearer(login()))).andReturn();
        String body = staff.getResponse().getContentAsString();
        assertThat(body).contains("\"source\":\"instagram\"").contains("\"campaign\":\"preorder-2027\"");
    }

    @Test
    void withoutASourceNothingIsStored() throws Exception {
        Order order = checkout(null, "eva2@example.com");
        assertThat(order.getUtmSource()).isNull();
        assertThat(order.getReferrerHost()).isNull();
        assertThat(order.getLandingPath()).isNull();

        MvcResult staff = mvc.perform(get("/api/orders/" + order.getId()).header("Authorization", bearer(login()))).andReturn();
        assertThat(staff.getResponse().getContentAsString()).contains("\"attribution\":null");
    }

    @Test
    void handMadeValuesAreCleanedBeforeTheyAreStored() throws Exception {
        Map<String, Object> raw = new HashMap<>();
        raw.put("source", "  FaceBook<script>alert(1)</script> ");
        raw.put("campaign", "x".repeat(250));
        raw.put("referrerHost", "https://evil.example/path?q=1");
        raw.put("landingPath", "/buy?fbclid=abc#top");
        raw.put("medium", "   ");
        Order order = checkout(raw, "eva3@example.com");

        assertThat(order.getUtmSource()).isEqualTo("facebookscriptalert1/script");
        assertThat(order.getUtmCampaign()).hasSize(100);
        assertThat(order.getUtmMedium()).isNull();
        assertThat(order.getReferrerHost()).isNull();
        assertThat(order.getLandingPath()).isEqualTo("/buy");
    }

    @Test
    void orderLinksNeverStoreTheirSecretToken() throws Exception {
        Order order = checkout(Map.of("referrerHost", "mail.google.com", "landingPath", "/form/AbC123secretToken_-x"), "eva5@example.com");
        assertThat(order.getLandingPath()).isEqualTo("/form");
        assertThat(AttributionDto.path("/pay/tok3n")).isEqualTo("/pay");
        assertThat(AttributionDto.path("/Track/AWG5CFZGE")).isEqualTo("/track");
        assertThat(AttributionDto.path("/track")).isEqualTo("/track");
        assertThat(AttributionDto.path("/buy/")).isEqualTo("/buy/");
    }

    @Test
    void cancellingAtStripeHandsTheSourceBackForTheRetry() throws Exception {
        Order order = checkout(Map.of("source", "meta", "campaign", "preorder-2027"), "eva6@example.com");
        String token = read(lastCheckout, "$.formToken");

        MvcResult left = mvc.perform(withIp(post("/api/shop/checkout/" + order.getCode() + "/abandon")).header("X-Form-Token", token)).andReturn();
        assertThat(left.getResponse().getStatus()).isEqualTo(200);
        assertThat((String) read(left, "$.source")).isEqualTo("meta");
        assertThat((String) read(left, "$.campaign")).isEqualTo("preorder-2027");
        // Someone without the order's token learns nothing.
        assertThat(mvc.perform(withIp(post("/api/shop/checkout/" + order.getCode() + "/abandon"))).andReturn().getResponse().getStatus()).isEqualTo(204);
        assertThat(mvc.perform(withIp(post("/api/shop/checkout/" + order.getCode() + "/abandon")).header("X-Form-Token", "wrong-token-wrong-token"))
                .andReturn().getResponse().getStatus()).isEqualTo(204);
    }

    @Test
    void waitlistSignUpStaysTransactionalSoItsConfirmationMailIsSent() throws Exception {
        // The confirmation listener runs after commit: without a transaction Spring drops the event.
        var method = com.artwithgab.awg_tracking.service.ShopService.class.getMethod("joinWaitlist", String.class, String.class, String.class);
        assertThat(method.isAnnotationPresent(org.springframework.transaction.annotation.Transactional.class)).isTrue();
    }

    @Test
    void anOversizedValueIsRefused() throws Exception {
        var req = multipart("/api/shop/checkout");
        Map<String, Object> payload = new HashMap<>(Map.of("customerName", "Eva Gruber", "email", "eva4@example.com", "phone", "+43 1 234",
                "acceptTerms", true, "items", List.of(Map.of("kind", "custom", "size", "big", "withName", false, "color", "red", "finish", "shiny"))));
        payload.put("attribution", Map.of("source", "x".repeat(301)));
        req.file(new MockMultipartFile("payload", "", "application/json", json(payload).getBytes()));
        assertThat(mvc.perform(withIp(req)).andReturn().getResponse().getStatus()).isEqualTo(400);
    }

    @Test
    void cleaningKeepsPlainLabels() {
        AttributionDto a = new AttributionDto("Google", "CPC", "Hund Kugel", null, "hundeportrait wien",
                "WWW.Google.AT", "/").cleaned();
        assertThat(a).isNotNull();
        assertThat(a.source()).isEqualTo("google");
        assertThat(a.medium()).isEqualTo("cpc");
        assertThat(a.campaign()).isEqualTo("hund kugel");
        assertThat(a.term()).isEqualTo("hundeportrait wien");
        assertThat(a.referrerHost()).isEqualTo("google.at");
        assertThat(a.landingPath()).isEqualTo("/");
        assertThat(new AttributionDto(" ", null, "<>", null, null, "not a host", "relative").cleaned()).isNull();
    }

    @Test
    void statisticsGroupPaidWebOrdersBySourceAndCampaign() {
        List<Order> sold = List.of(
                web("instagram", "preorder-2027", null, "60.00"),
                web("instagram", "preorder-2027", null, "55.00"),
                web(null, null, "google.com", "50.00"),
                web(null, null, null, "45.00"),
                stall("30.00"));

        List<StatsDto.WebSourceRow> rows = StatsService.webSources(sold);

        assertThat(rows).extracting(StatsDto.WebSourceRow::source).containsExactly("instagram", "google.com", "direct");
        assertThat(rows.getFirst().campaign()).isEqualTo("preorder-2027");
        assertThat(rows.getFirst().orders()).isEqualTo(2);
        assertThat(rows.getFirst().revenue()).isEqualByComparingTo("115.00");
        assertThat(rows.get(2).campaign()).isNull();
    }

    private static Order web(String source, String campaign, String referrer, String total) {
        Order o = new Order();
        o.setSource(OrderSource.WEB);
        o.setUtmSource(source);
        o.setUtmCampaign(campaign);
        o.setReferrerHost(referrer);
        o.setTotal(new BigDecimal(total));
        return o;
    }

    private static Order stall(String total) {
        Order o = new Order();
        o.setSource(OrderSource.STALL);
        o.setTotal(new BigDecimal(total));
        return o;
    }
}
