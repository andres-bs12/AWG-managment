package com.artwithgab.awg_tracking;

import com.artwithgab.awg_tracking.model.Order;
import com.artwithgab.awg_tracking.model.OrderItem;
import com.artwithgab.awg_tracking.model.PaintingDay;
import com.artwithgab.awg_tracking.payment.StripeClient;
import com.artwithgab.awg_tracking.repository.OrderRepository;
import com.artwithgab.awg_tracking.repository.PaintingDayRepository;
import com.artwithgab.awg_tracking.service.mail.CustomerMailComposer;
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
 * Pre-orders of the web shop (owner, 2026-12-14): staff set the day painting starts again. Once the season has no
 * room left (or staff start them by hand) web orders are painted from that day on and sent by Post, also after the
 * "before Christmas" limit, and the customer is told the month they ship, never a date.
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
    @Autowired
    PaintingDayRepository paintingDays;
    @Autowired
    CustomerMailComposer mails;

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

    /** Staff set the day painting starts again on the Stock screen (null: no pre-orders) and may start them now. */
    private MvcResult preorder(String token, String paintFrom, boolean now) throws Exception {
        Map<String, Object> body = new HashMap<>();
        body.put("paintFrom", paintFrom);
        body.put("now", now);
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

    /** The season has no room left: Gaby paints no more until the pre-order day. */
    private void seasonFull() {
        for (LocalDate date = LocalDate.parse(WED); date.isBefore(LocalDate.parse(PREORDER)); date = date.plusDays(1)) {
            var day = new PaintingDay();
            day.setDate(date);
            day.setOpen(false);
            paintingDays.save(day);
        }
    }

    private Order orderOf(MvcResult checkout) throws Exception {
        assertThat(checkout.getResponse().getStatus()).as(checkout.getResponse().getContentAsString()).isEqualTo(200);
        return orders.findByCodeIgnoreCase(read(checkout, "$.orderCode")).orElseThrow();
    }

    /** A Post checkout: a parcel of the season is confirmed by its arrival date, a pre-order as a pre-order. */
    private MvcResult checkout(String pickupDate, String expectedArrivalTo) throws Exception {
        return checkout(pickupDate, expectedArrivalTo, false);
    }

    private MvcResult preorderCheckout() throws Exception {
        return checkout(null, null, true);
    }

    private MvcResult checkout(String pickupDate, String expectedArrivalTo, boolean preorder) throws Exception {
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
            if (expectedArrivalTo != null) payload.put("expectedArrivalTo", expectedArrivalTo);
            if (preorder) payload.put("preorder", true);
        }
        req.file(new MockMultipartFile("payload", "", "application/json", json(payload).getBytes()));
        return mvc.perform(withIp(req)).andReturn();
    }

    @Test
    void theNormalSeasonHasNoPreorder() throws Exception {
        MvcResult config = config();
        assertThat(this.<Object>read(config, "$.preorderFrom")).isNull();
        assertThat(this.<Object>read(config, "$.preorderShipsFrom")).isNull();
        // Painted tomorrow and collected on the first collection of the season.
        MvcResult quote = quote();
        assertThat(this.<String>read(quote, "$.collectionDate")).isEqualTo("2026-12-01");
        assertThat(this.<Boolean>read(quote, "$.preorder")).isFalse();
    }

    @Test
    void whileTheSeasonHasRoomTheShopSellsItAndNotAPreorder() throws Exception {
        MvcResult saved = preorder(login(), PREORDER, false);
        assertThat(saved.getResponse().getStatus()).as(saved.getResponse().getContentAsString()).isEqualTo(200);
        assertThat(this.<String>read(saved, "$.preorderPaintFrom")).isEqualTo(PREORDER);
        assertThat(this.<Boolean>read(saved, "$.preorderNow")).isFalse();

        assertThat(this.<Object>read(config(), "$.preorderFrom")).isNull();
        MvcResult quote = quote();
        assertThat(this.<String>read(quote, "$.collectionDate")).isEqualTo("2026-12-01");
        assertThat(this.<Boolean>read(quote, "$.preorder")).isFalse();

        Order order = orderOf(checkout(null, read(quote, "$.arrivalTo")));
        assertThat(order.isPreorder()).isFalse();
        assertThat(order.getOrderItems().getFirst().getPaintStart().toLocalDate()).isEqualTo(LocalDate.parse(WED));
    }

    @Test
    void preordersTakeOverOnTheirOwnWhenTheSeasonIsFull() throws Exception {
        preorder(login(), PREORDER, false);
        seasonFull();

        MvcResult config = config();
        assertThat(this.<String>read(config, "$.preorderFrom")).isEqualTo(PREORDER);
        // Painted Mon 28 Dec, handed to the Post on Tue 29 Dec.
        assertThat(this.<String>read(config, "$.preorderShipsFrom")).isEqualTo("2026-12-29");
        assertThat(this.<Boolean>read(config, "$.seasonOver")).isFalse();

        MvcResult quote = quote();
        assertThat(this.<Boolean>read(quote, "$.available")).isTrue();
        assertThat(this.<Boolean>read(quote, "$.preorder")).isTrue();
        assertThat(this.<String>read(quote, "$.collectionDate")).isEqualTo("2026-12-29");

        Order order = orderOf(preorderCheckout());
        assertThat(order.isPreorder()).isTrue();
        OrderItem item = order.getOrderItems().getFirst();
        assertThat(item.getPaintStart().toLocalDate()).isEqualTo(LocalDate.parse(PREORDER));
        assertThat(item.getHandoffDate()).isEqualTo(LocalDate.parse("2026-12-29"));
        // Past the 23 Dec limit of the season.
        assertThat(item.getArrivalTo()).isAfter(LocalDate.parse("2026-12-23"));
    }

    @Test
    void withoutAPreorderDayAFullSeasonIsJustSoldOut() throws Exception {
        seasonFull();
        assertThat(this.<Object>read(config(), "$.preorderFrom")).isNull();
        assertThat(this.<Boolean>read(quote(), "$.available")).isFalse();
        MvcResult checkout = preorderCheckout();
        assertThat(checkout.getResponse().getStatus()).isEqualTo(409);
        assertThat(this.<String>read(checkout, "$.code")).isEqualTo("SHIPPING_UNAVAILABLE");
    }

    @Test
    void staffStartPreordersNowAndTheSeasonIsNoLongerSoldOnline() throws Exception {
        MvcResult saved = preorder(login(), PREORDER, true);
        assertThat(this.<Boolean>read(saved, "$.preorderNow")).isTrue();
        assertThat(this.<String>read(config(), "$.preorderFrom")).isEqualTo(PREORDER);

        MvcResult quote = quote();
        assertThat(this.<Boolean>read(quote, "$.preorder")).isTrue();
        assertThat(this.<String>read(quote, "$.collectionDate")).isEqualTo("2026-12-29");

        MvcResult days = mvc.perform(withIp(post("/api/shop/pickup-days")).contentType(MediaType.APPLICATION_JSON)
                .content(json(Map.of("items", List.of(Map.of("kind", "custom", "withName", false)))))).andReturn();
        assertThat(this.<List<Object>>read(days, "$")).isEmpty();
        // A page loaded before the switch still offers Sat 28 Nov: the server refuses it and nothing is reserved.
        MvcResult pickup = checkout(SAT, null);
        assertThat(pickup.getResponse().getStatus()).isEqualTo(400);
        assertThat(this.<String>read(pickup, "$.code")).isEqualTo("PICKUP_DAY_INVALID");
        assertThat(orders.count()).isZero();

        assertThat(orderOf(preorderCheckout()).getOrderItems().getFirst().getPaintStart().toLocalDate())
                .isEqualTo(LocalDate.parse(PREORDER));
    }

    @Test
    void aCustomerWhoAgreedToASeasonDateIsAskedAgainBeforeItBecomesAPreorder() throws Exception {
        // The page showed "arrives by 4 Dec"; meanwhile the season filled up and only a pre-order is left.
        String seasonArrival = read(quote(), "$.arrivalTo");
        preorder(login(), PREORDER, true);

        MvcResult stale = checkout(null, seasonArrival);
        assertThat(stale.getResponse().getStatus()).isEqualTo(409);
        assertThat(this.<String>read(stale, "$.code")).isEqualTo("SHIPPING_WINDOW_CHANGED");
        assertThat(orders.count()).isZero();
    }

    @Test
    void aCustomerWhoAgreedToAPreorderIsAskedAgainWhenTheSeasonHasRoomAgain() throws Exception {
        // The page offered "ships from March"; staff then turned the pre-orders off and December is free.
        MvcResult stale = preorderCheckout();
        assertThat(stale.getResponse().getStatus()).isEqualTo(409);
        assertThat(this.<String>read(stale, "$.code")).isEqualTo("SHIPPING_WINDOW_CHANGED");
        assertThat(orders.count()).isZero();
    }

    @Test
    void aPreorderMonthsAheadIsPlannedFromItsOwnStart() throws Exception {
        // Mon 1 Mar 2027 is 97 days away, past the 60 days the shop plans ahead in the season.
        preorder(login(), "2027-03-01", true);
        assertThat(this.<String>read(config(), "$.preorderShipsFrom")).isEqualTo("2027-03-02");

        MvcResult quote = quote();
        assertThat(this.<Boolean>read(quote, "$.available")).isTrue();
        assertThat(this.<String>read(quote, "$.collectionDate")).isEqualTo("2027-03-02");

        Order order = orderOf(preorderCheckout());
        assertThat(order.getOrderItems().getFirst().getPaintStart().toLocalDate()).isEqualTo(LocalDate.parse("2027-03-01"));
    }

    @Test
    void aPreorderTellsTheCustomerTheMonthItShipsAndNoDate() throws Exception {
        preorder(login(), "2027-03-01", true);
        Order order = orderOf(preorderCheckout());

        MvcResult track = mvc.perform(withIp(get("/api/track/" + order.getCode()))).andReturn();
        assertThat(this.<Boolean>read(track, "$.when.preorder")).isTrue();
        assertThat(this.<String>read(track, "$.when.date")).isEqualTo("2027-03-02");

        var parcel = mails.view(order).post();
        assertThat(parcel.shipsFrom()).isEqualTo("ab März 2027");
        order.setLocale("en");
        assertThat(mails.view(order).post().shipsFrom()).isEqualTo("from March 2027");
        String mail = com.artwithgab.awg_tracking.service.mail.CustomerMailTemplates.confirmed(mails.view(order)).html();
        assertThat(mail).contains("from March 2027").doesNotContain("Estimated delivery").doesNotContain("4 March");

        // Once the parcel has left, the arrival dates are what matters again.
        order.getOrderItems().forEach(item -> item.setHandedOver(true));
        assertThat(mails.view(order).post().shipsFrom()).isNull();
    }

    @Test
    void savingPricesKeepsPreorderAndPreorderKeepsThePriceRevision() throws Exception {
        String token = login();
        long before = ((Number) read(preorder(token, PREORDER, true), "$.revision")).longValue();
        // Setting the pre-order is not a price change: an open price form does not get a conflict.
        assertThat(before).isZero();

        MvcResult prices = savePrices(token);
        assertThat(prices.getResponse().getStatus()).as(prices.getResponse().getContentAsString()).isEqualTo(200);
        assertThat(this.<String>read(prices, "$.preorderPaintFrom")).isEqualTo(PREORDER);
        assertThat(this.<Boolean>read(prices, "$.preorderNow")).isTrue();

        MvcResult off = preorder(token, null, true);
        assertThat(off.getResponse().getStatus()).isEqualTo(200);
        assertThat(this.<Object>read(off, "$.preorderPaintFrom")).isNull();
        // Without a day there is nothing to start.
        assertThat(this.<Boolean>read(off, "$.preorderNow")).isFalse();
        assertThat(this.<Object>read(config(), "$.preorderFrom")).isNull();
        assertThat(this.<Number>read(off, "$.customPrice").doubleValue()).isEqualTo(50.0);
    }

    @Test
    void onlyStaffChangeThePreorderAndADateThatDoesNotExistIsRefused() throws Exception {
        assertThat(mvc.perform(put("/api/prices/preorder").contentType(MediaType.APPLICATION_JSON)
                .content("{\"paintFrom\":\"2027-01-18\"}")).andReturn().getResponse().getStatus()).isEqualTo(401);
        assertThat(preorder(login(), "2027-02-30", true).getResponse().getStatus()).isEqualTo(400);
        assertThat(this.<Object>read(config(), "$.preorderFrom")).isNull();
    }
}
