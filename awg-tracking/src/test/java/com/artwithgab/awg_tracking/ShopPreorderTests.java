package com.artwithgab.awg_tracking;

import com.artwithgab.awg_tracking.model.OrderItem;
import com.artwithgab.awg_tracking.payment.StripeClient;
import com.artwithgab.awg_tracking.repository.OrderRepository;
import com.artwithgab.awg_tracking.repository.PriceSettingRepository;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.MediaType;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MvcResult;

import java.math.BigDecimal;
import java.time.LocalDate;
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
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;

/**
 * Pre-order mode of the web shop (owner, 2026-12-14): the season is sold out, staff set the day painting starts
 * again, and web orders are painted from that day on and sent by Post, also after the "before Christmas" limit.
 * "Today" is Tue 24 Nov 2026 and the pre-order painting starts on Mon 28 Dec 2026.
 */
@TestPropertySource(properties = {
        "awg.shop.enabled=true",
        "spring.datasource.url=jdbc:h2:mem:awgShopPreorder;MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE;DEFAULT_NULL_ORDERING=HIGH;DB_CLOSE_DELAY=-1"
})
class ShopPreorderTests extends ApiTestSupport {
    private static final String PREORDER = "2026-12-28";
    private static final byte[] JPEG = TestImages.jpeg();
    private static final AtomicInteger SESSION = new AtomicInteger();

    @MockitoBean
    StripeClient stripe;
    @Autowired
    OrderRepository orders;
    @Autowired
    PriceSettingRepository priceSettings;

    @BeforeEach
    void stripeOk() {
        when(stripe.isConfigured()).thenReturn(true);
        when(stripe.createCheckoutSession(anyString(), anyString(), anyString(), anyList(), any()))
                .thenAnswer(call -> {
                    String id = "cs_test_preorder_" + SESSION.incrementAndGet();
                    return new StripeClient.Session(id, "https://checkout.stripe.test/" + id);
                });
        when(stripe.expireOrReconcile(anyString())).thenReturn("expired");
    }

    @AfterEach
    void normalSeason() {
        priceSettings.deleteAll();
    }

    /** Staff set the day painting starts again on the Stock screen; null goes back to the normal season. */
    private MvcResult preorder(String token, String paintFrom) throws Exception {
        Map<String, Object> body = new HashMap<>();
        body.put("paintFrom", paintFrom);
        return mvc.perform(put("/api/prices/preorder").header("Authorization", bearer(token))
                .contentType(MediaType.APPLICATION_JSON).content(json(body))).andReturn();
    }

    /** Saves the prices as a Stock screen does, also one loaded before pre-order existed. */
    private MvcResult savePrices(String token) throws Exception {
        long revision = ((Number) read(mvc.perform(get("/api/prices").header("Authorization", bearer(token))).andReturn(),
                "$.revision")).longValue();
        Map<String, Object> body = Map.of("customPrice", new BigDecimal("50.00"), "customMediumPrice", new BigDecimal("45.00"),
                "finishedPrice", new BigDecimal("35.00"), "nameExtra", new BigDecimal("5.00"), "shippingFee", new BigDecimal("5.00"),
                "postCollectionDays", List.of("tuesday", "friday"), "expectedRevision", revision);
        return mvc.perform(put("/api/prices").header("Authorization", bearer(token))
                .contentType(MediaType.APPLICATION_JSON).content(json(body))).andReturn();
    }

    private MvcResult config() throws Exception {
        return mvc.perform(get("/api/shop/config")).andReturn();
    }

    private MvcResult quote() throws Exception {
        return mvc.perform(withIp(post("/api/shop/shipping-quote")).contentType(MediaType.APPLICATION_JSON)
                .content(json(Map.of("items", List.of(Map.of("kind", "custom", "withName", false)))))).andReturn();
    }

    private MvcResult checkout(String pickupDate, String expectedArrivalTo) throws Exception {
        var req = multipart("/api/shop/checkout");
        Map<String, Object> item = Map.of("kind", "custom", "size", "big", "withName", false,
                "color", "red", "finish", "shiny", "photos", List.of(Map.of("id", "p0", "name", "luna.jpg")));
        req.file(new MockMultipartFile("photo-p0", "luna.jpg", "image/jpeg", JPEG));
        Map<String, Object> payload = new HashMap<>(Map.of("customerName", "Eva Gruber", "email", "eva@example.com", "phone", "+43 1 234",
                "acceptTerms", true, "items", List.of(item)));
        if (pickupDate != null) {
            payload.putAll(Map.of("deliveryKind", "market", "deliveryDate", pickupDate, "pickupTime", "15:30"));
        } else {
            payload.put("address", Map.of("line1", "Hauptplatz 1", "city", "Linz", "postalCode", "4020"));
            payload.put("expectedArrivalTo", expectedArrivalTo);
        }
        req.file(new MockMultipartFile("payload", "", "application/json", json(payload).getBytes()));
        return mvc.perform(withIp(req)).andReturn();
    }

    @Test
    void theNormalSeasonHasNoPreorder() throws Exception {
        MvcResult config = config();
        assertThat(this.<Object>read(config, "$.preorderFrom")).isNull();
        assertThat(this.<Object>read(config, "$.preorderDeliveryFrom")).isNull();
        // Painted tomorrow and collected on the first collection of the season.
        assertThat(this.<String>read(quote(), "$.collectionDate")).isEqualTo("2026-12-01");
    }

    @Test
    void staffTurnPreorderOnAndTheShopSaysFromWhen() throws Exception {
        MvcResult saved = preorder(login(), PREORDER);
        assertThat(saved.getResponse().getStatus()).as(saved.getResponse().getContentAsString()).isEqualTo(200);
        assertThat(this.<String>read(saved, "$.preorderPaintFrom")).isEqualTo(PREORDER);

        MvcResult config = config();
        assertThat(this.<String>read(config, "$.preorderFrom")).isEqualTo(PREORDER);
        // Painted Mon 28 Dec, collected Tue 29 Dec, two working days: Thu 31 Dec.
        assertThat(this.<String>read(config, "$.preorderDeliveryFrom")).isEqualTo("2026-12-31");
        assertThat(this.<Boolean>read(config, "$.seasonOver")).isFalse();
    }

    @Test
    void aPreorderIsPaintedFromThePreorderDayAndGoesByPostAfterChristmas() throws Exception {
        preorder(login(), PREORDER);

        MvcResult quote = quote();
        assertThat(this.<Boolean>read(quote, "$.available")).isTrue();
        assertThat(this.<String>read(quote, "$.collectionDate")).isEqualTo("2026-12-29");
        assertThat(this.<String>read(quote, "$.arrivalFrom")).isEqualTo("2026-12-31");
        String arrivalTo = read(quote, "$.arrivalTo");
        // Past the 23 Dec limit of the normal season.
        assertThat(LocalDate.parse(arrivalTo)).isAfter(LocalDate.parse("2026-12-23"));

        MvcResult checkout = checkout(null, arrivalTo);
        assertThat(checkout.getResponse().getStatus()).as(checkout.getResponse().getContentAsString()).isEqualTo(200);
        OrderItem item = orders.findByCodeIgnoreCase(read(checkout, "$.orderCode")).orElseThrow().getOrderItems().getFirst();
        assertThat(item.getPaintStart().toLocalDate()).isEqualTo(LocalDate.parse(PREORDER));
        assertThat(item.getHandoffDate()).isEqualTo(LocalDate.parse("2026-12-29"));
        assertThat(item.getArrivalTo()).isEqualTo(LocalDate.parse(arrivalTo));
    }

    @Test
    void aPreorderCannotBePickedUpAtAStall() throws Exception {
        preorder(login(), PREORDER);

        MvcResult days = mvc.perform(withIp(post("/api/shop/pickup-days")).contentType(MediaType.APPLICATION_JSON)
                .content(json(Map.of("items", List.of(Map.of("kind", "custom", "withName", false)))))).andReturn();
        assertThat(this.<List<Object>>read(days, "$")).isEmpty();

        // A page loaded before the switch still offers Sat 28 Nov: the server refuses it and nothing is reserved.
        MvcResult checkout = checkout(SAT, null);
        assertThat(checkout.getResponse().getStatus()).isEqualTo(400);
        assertThat(this.<String>read(checkout, "$.code")).isEqualTo("PICKUP_DAY_INVALID");
        assertThat(orders.count()).isZero();
    }

    @Test
    void savingPricesKeepsPreorderAndPreorderKeepsThePriceRevision() throws Exception {
        String token = login();
        long before = ((Number) read(preorder(token, PREORDER), "$.revision")).longValue();
        // Turning the mode on is not a price change: an open price form does not get a conflict.
        assertThat(before).isZero();

        MvcResult prices = savePrices(token);
        assertThat(prices.getResponse().getStatus()).as(prices.getResponse().getContentAsString()).isEqualTo(200);
        assertThat(this.<String>read(prices, "$.preorderPaintFrom")).isEqualTo(PREORDER);

        MvcResult off = preorder(token, null);
        assertThat(off.getResponse().getStatus()).isEqualTo(200);
        assertThat(this.<Object>read(off, "$.preorderPaintFrom")).isNull();
        assertThat(this.<Object>read(config(), "$.preorderFrom")).isNull();
        assertThat(this.<Number>read(off, "$.customPrice").doubleValue()).isEqualTo(50.0);
    }

    @Test
    void onlyStaffChangeThePreorderAndADateThatDoesNotExistIsRefused() throws Exception {
        assertThat(mvc.perform(put("/api/prices/preorder").contentType(MediaType.APPLICATION_JSON)
                .content("{\"paintFrom\":\"2027-01-18\"}")).andReturn().getResponse().getStatus()).isEqualTo(401);
        assertThat(preorder(login(), "2027-02-30").getResponse().getStatus()).isEqualTo(400);
        assertThat(this.<Object>read(config(), "$.preorderFrom")).isNull();
    }
}
