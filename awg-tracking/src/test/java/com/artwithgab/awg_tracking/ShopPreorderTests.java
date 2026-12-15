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
        return checkout(pickupDate, expectedArrivalTo, false, null);
    }

    /** A pre-order agreed whatever its month. */
    private MvcResult preorderCheckout() throws Exception {
        return checkout(null, null, true, "2099-12");
    }

    /** As the shop page sends it: the pre-order with the month it was shown with. */
    private MvcResult preorderCheckout(String shipMonth) throws Exception {
        return checkout(null, null, true, shipMonth);
    }

    /** The current shop page says `preorder: false` with a season date; a page from before pre-orders says nothing. */
    private boolean seasonPage;

    private MvcResult checkout(String pickupDate, String expectedArrivalTo, boolean preorder, String shipMonth) throws Exception {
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
            else if (seasonPage) payload.put("preorder", false);
            if (shipMonth != null) payload.put("expectedShipMonth", shipMonth);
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
        assertThat(this.<String>read(config, "$.preorderShipsFrom")).isEqualTo("2026-12-01");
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
    void aPreorderIsHeldToTheMonthTheCustomerWasShown() throws Exception {
        preorder(login(), "2027-03-01", true);
        // The page showed "from February": the plan now ships in March, so the customer is asked again.
        MvcResult later = preorderCheckout("2027-02");
        assertThat(later.getResponse().getStatus()).isEqualTo(409);
        assertThat(this.<String>read(later, "$.code")).isEqualTo("SHIPPING_WINDOW_CHANGED");
        assertThat(orders.count()).isZero();
        // The month shown, or an earlier parcel than promised, is what was agreed.
        assertThat(orderOf(preorderCheckout("2027-03")).isPreorder()).isTrue();
        assertThat(orderOf(preorderCheckout("2027-04")).isPreorder()).isTrue();
    }

    @Test
    void aPageFromBeforePreordersConfirmsThePreorderByItsDates() throws Exception {
        // An open tab with the old code shows a pre-order as dates and sends them back: that is what was agreed.
        preorder(login(), "2027-03-01", true);
        Order order = orderOf(checkout(null, read(quote(), "$.arrivalTo")));
        assertThat(order.isPreorder()).isTrue();
        // A date that slipped is still asked again.
        MvcResult stale = checkout(null, "2027-03-03");
        assertThat(stale.getResponse().getStatus()).isEqualTo(409);
        // A pre-order needs the month it was shown with.
        assertThat(checkout(null, null, true, null).getResponse().getStatus()).isEqualTo(409);
    }

    @Test
    void aSeasonDateNeverBecomesAPreorderEvenWithTheSameDates() throws Exception {
        // The page showed this season's dates; staff then start pre-orders painted from tomorrow, whose parcel
        // arrives no later than agreed. The customer agreed to a parcel of this season, not to a pre-order.
        preorder(login(), WED, true);
        assertThat(this.<Boolean>read(quote(), "$.preorder")).isTrue();
        seasonPage = true;
        MvcResult turned = checkout(null, "2099-12-31");
        assertThat(turned.getResponse().getStatus()).isEqualTo(409);
        assertThat(this.<String>read(turned, "$.code")).isEqualTo("SHIPPING_WINDOW_CHANGED");
        assertThat(orders.count()).isZero();
    }

    @Test
    void theShopNamesTheMonthAParcelOrderedNowWouldLeave() throws Exception {
        preorder(login(), "2027-03-01", true);
        // Gaby paints nothing in the first two weeks of March: the first parcel leaves later than the day after.
        for (LocalDate date = LocalDate.parse("2027-03-01"); date.isBefore(LocalDate.parse("2027-04-01")); date = date.plusDays(1)) {
            var day = new PaintingDay();
            day.setDate(date);
            day.setOpen(false);
            paintingDays.save(day);
        }
        String shipsFrom = read(config(), "$.preorderShipsFrom");
        // The month of the quote, as its first day: the shop names no day.
        assertThat(shipsFrom).isEqualTo("2027-04-01");
        assertThat(this.<String>read(quote(), "$.collectionDate")).startsWith("2027-04");
    }

    @Test
    void aMistypedPreorderDayIsRefused() throws Exception {
        String token = login();
        // Last year's date would sell this season's free slots as pre-orders; a far year would create years of days.
        assertThat(preorder(token, "2026-01-11", true).getResponse().getStatus()).isEqualTo(400);
        assertThat(preorder(token, "2207-03-01", true).getResponse().getStatus()).isEqualTo(400);
        assertThat(this.<Object>read(config(), "$.preorderFrom")).isNull();
        assertThat(preorder(token, TUE, false).getResponse().getStatus()).isEqualTo(200);
    }

    @Test
    void aPreorderMonthsAheadIsPlannedFromItsOwnStart() throws Exception {
        // Mon 1 Mar 2027 is 97 days away, past the 60 days the shop plans ahead in the season.
        preorder(login(), "2027-03-01", true);
        assertThat(this.<String>read(config(), "$.preorderShipsFrom")).isEqualTo("2027-03-01");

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
        // The month only: no planned day leaves the server while the parcel has not left.
        assertThat(this.<String>read(track, "$.when.date")).isEqualTo("2027-03-01");
        assertThat(this.<Object>read(track, "$.when.arrivalFrom")).isNull();
        assertThat(this.<Object>read(track, "$.items[0].arrivalTo")).isNull();
        assertThat(this.<Object>read(track, "$.delivery.deliveryDate")).isNull();
        assertThat(track.getResponse().getContentAsString()).doesNotContain("2027-03-02", "2027-03-04", "2027-03-05");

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
    void aPreorderHandedToThePostCountsItsDatesFromThatDay() throws Exception {
        String token = login();
        preorder(token, "2027-03-01", true);
        Order order = orderOf(preorderCheckout("2027-03"));
        // Paid and painted early: Gaby hands the parcel in today (Tue 24 Nov 2026), months before the plan.
        order.setCheckoutStatus(com.artwithgab.awg_tracking.enums.CheckoutStatus.CONFIRMED);
        order.setPaymentState(com.artwithgab.awg_tracking.enums.PaymentState.PAID);
        order.setAmountPaid(order.getTotal());
        order.getOrderItems().forEach(item -> item.setProductionStatus(com.artwithgab.awg_tracking.enums.ProductionStatus.FINISHED));
        orders.flush();

        MvcResult handed = mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch("/api/orders/" + order.getId() + "/handed-over")
                .header("Authorization", bearer(token)).contentType(MediaType.APPLICATION_JSON).content(json(Map.of("handedOver", true)))).andReturn();
        assertThat(handed.getResponse().getStatus()).as(handed.getResponse().getContentAsString()).isEqualTo(204);

        OrderItem item = orders.findById(order.getId()).orElseThrow().getOrderItems().getFirst();
        assertThat(item.getHandoffDate()).isEqualTo(LocalDate.parse(TUE));
        // Two to three working days from the real hand-in, not the March plan.
        assertThat(item.getArrivalFrom()).isEqualTo(LocalDate.parse("2026-11-26"));
        MvcResult track = mvc.perform(withIp(get("/api/track/" + order.getCode()))).andReturn();
        assertThat(this.<Boolean>read(track, "$.when.preorder")).isFalse();
        assertThat(this.<String>read(track, "$.when.arrivalFrom")).isEqualTo("2026-11-26");

        // Undone: the mistaken hand-in day is not the plan; the customer reads a month again.
        MvcResult undone = mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch("/api/orders/" + order.getId() + "/handed-over")
                .header("Authorization", bearer(token)).contentType(MediaType.APPLICATION_JSON).content(json(Map.of("handedOver", false)))).andReturn();
        assertThat(undone.getResponse().getStatus()).isEqualTo(204);
        item = orders.findById(order.getId()).orElseThrow().getOrderItems().getFirst();
        assertThat(item.getHandoffDate()).isAfter(LocalDate.parse("2027-03-01"));
        track = mvc.perform(withIp(get("/api/track/" + order.getCode()))).andReturn();
        assertThat(this.<Boolean>read(track, "$.when.preorder")).isTrue();
        assertThat(this.<String>read(track, "$.when.date")).isEqualTo("2027-03-01");
    }

    @Test
    void partOfAPreorderParcelLeavingEarlyKeepsTheMonthOfTheRest() throws Exception {
        String token = login();
        preorder(token, "2027-03-01", true);
        Order order = orderOf(preorderCheckout("2027-03"));
        // A second ornament of the same parcel, planned like the first.
        OrderItem first = order.getOrderItems().getFirst();
        OrderItem second = new OrderItem();
        second.setOrder(order);
        second.setItemKind(first.getItemKind());
        second.setOrnamentSize(first.getOrnamentSize());
        second.setCustomColor(first.getCustomColor());
        second.setCustomFinish(first.getCustomFinish());
        second.setCost(first.getCost());
        second.setDeliveryKind(first.getDeliveryKind());
        second.setHandoffDate(first.getHandoffDate());
        second.setArrivalFrom(first.getArrivalFrom());
        second.setArrivalTo(first.getArrivalTo());
        second.setProductionStatus(com.artwithgab.awg_tracking.enums.ProductionStatus.FINISHED);
        order.getOrderItems().add(second);
        first.setProductionStatus(com.artwithgab.awg_tracking.enums.ProductionStatus.FINISHED);
        order.setCheckoutStatus(com.artwithgab.awg_tracking.enums.CheckoutStatus.CONFIRMED);
        order.setPaymentState(com.artwithgab.awg_tracking.enums.PaymentState.PAID);
        order.setAmountPaid(order.getTotal());
        orders.saveAndFlush(order);
        LocalDate planned = first.getHandoffDate();

        // Only the first leaves today: Track still names the month of what is to come.
        MvcResult handed = mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch("/api/orders/" + order.getId() + "/handed-over")
                .header("Authorization", bearer(token)).contentType(MediaType.APPLICATION_JSON)
                .content(json(Map.of("handedOver", true, "itemIds", List.of(first.getId().toString()))))).andReturn();
        assertThat(handed.getResponse().getStatus()).as(handed.getResponse().getContentAsString()).isEqualTo(204);
        // Staff still list it as to send, with the day of what is to come.
        MvcResult open = mvc.perform(get("/api/orders?preorder=true&handover=open").header("Authorization", bearer(token))).andReturn();
        assertThat(this.<String>read(open, "$.orders[0].code")).isEqualTo(order.getCode());
        assertThat(this.<String>read(open, "$.orders[0].nextHandoffDate")).isEqualTo(planned.toString());
        MvcResult track = mvc.perform(withIp(get("/api/track/" + order.getCode()))).andReturn();
        assertThat(this.<Boolean>read(track, "$.when.preorder")).isTrue();
        assertThat(this.<String>read(track, "$.when.date")).isEqualTo("2027-03-01");

        // Not finished after all: its hand-over is undone and it rejoins the plan of the rest.
        MvcResult reopened = mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch("/api/orders/" + order.getId() + "/items/" + first.getId() + "/status")
                .header("Authorization", bearer(token)).contentType(MediaType.APPLICATION_JSON).content(json(Map.of("status", "in_progress")))).andReturn();
        assertThat(reopened.getResponse().getStatus()).as(reopened.getResponse().getContentAsString()).isLessThan(300);
        OrderItem again = orders.findById(order.getId()).orElseThrow().getOrderItems().stream().filter(i -> i.getId().equals(first.getId())).findFirst().orElseThrow();
        assertThat(again.isHandedOver()).isFalse();
        assertThat(again.getHandoffDate()).isEqualTo(planned);
    }

    @Test
    void staffListPreordersApartFromTheSeasonsSales() throws Exception {
        String token = login();
        Order season = orderOf(checkout(null, read(quote(), "$.arrivalTo")));
        preorder(token, "2027-03-01", true);
        Order pre = orderOf(preorderCheckout("2027-03"));
        for (Order order : List.of(season, pre)) order.setCheckoutStatus(com.artwithgab.awg_tracking.enums.CheckoutStatus.CONFIRMED);
        orders.flush();

        MvcResult only = mvc.perform(get("/api/orders?preorder=true").header("Authorization", bearer(token))).andReturn();
        assertThat(this.<Integer>read(only, "$.totalElements")).isEqualTo(1);
        assertThat(this.<String>read(only, "$.orders[0].code")).isEqualTo(pre.getCode());
        assertThat(this.<Boolean>read(only, "$.orders[0].preorder")).isTrue();
        MvcResult rest = mvc.perform(get("/api/orders?preorder=false").header("Authorization", bearer(token))).andReturn();
        assertThat(this.<String>read(rest, "$.orders[0].code")).isEqualTo(season.getCode());
        assertThat(this.<Integer>read(rest, "$.totalElements")).isEqualTo(1);
        // Nothing of the pre-order has been sent yet.
        assertThat(this.<Integer>read(mvc.perform(get("/api/orders?preorder=true&handover=open").header("Authorization", bearer(token))).andReturn(), "$.totalElements")).isEqualTo(1);
        assertThat(this.<Integer>read(mvc.perform(get("/api/orders?preorder=true&handover=sent").header("Authorization", bearer(token))).andReturn(), "$.totalElements")).isZero();
        // The totals count the pre-orders only, and the old call lists both.
        assertThat(this.<Integer>read(only, "$.received.count")).isEqualTo(1);
        MvcResult all = mvc.perform(get("/api/orders").header("Authorization", bearer(token))).andReturn();
        assertThat(this.<Integer>read(all, "$.totalElements")).isEqualTo(2);
        assertThat(this.<Boolean>read(rest, "$.orders[0].preorder")).isFalse();
        // Painted and handed in: it moves from "to send" to "sent".
        pre.setPaymentState(com.artwithgab.awg_tracking.enums.PaymentState.PAID);
        pre.setAmountPaid(pre.getTotal());
        pre.getOrderItems().forEach(item -> item.setProductionStatus(com.artwithgab.awg_tracking.enums.ProductionStatus.FINISHED));
        orders.flush();
        assertThat(mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch("/api/orders/" + pre.getId() + "/handed-over")
                .header("Authorization", bearer(token)).contentType(MediaType.APPLICATION_JSON).content(json(Map.of("handedOver", true)))).andReturn().getResponse().getStatus()).isEqualTo(204);
        MvcResult sent = mvc.perform(get("/api/orders?preorder=true&handover=sent").header("Authorization", bearer(token))).andReturn();
        assertThat(this.<String>read(sent, "$.orders[0].code")).isEqualTo(pre.getCode());
        assertThat(this.<Integer>read(mvc.perform(get("/api/orders?preorder=true&handover=open").header("Authorization", bearer(token))).andReturn(), "$.totalElements")).isZero();
        assertThat(mvc.perform(get("/api/orders?handover=later").header("Authorization", bearer(token))).andReturn().getResponse().getStatus()).isEqualTo(400);
        assertThat(mvc.perform(get("/api/orders?preorder=true")).andReturn().getResponse().getStatus()).isEqualTo(401);
    }

    @Test
    void theCustomerFormCarriesNoPlannedDayOfAPreorder() throws Exception {
        preorder(login(), "2027-03-01", true);
        Order order = orderOf(preorderCheckout("2027-03"));
        order.setCheckoutStatus(com.artwithgab.awg_tracking.enums.CheckoutStatus.CONFIRMED);
        orders.flush();
        MvcResult form = mvc.perform(withIp(get("/api/forms/" + order.getFormToken()))).andReturn();
        assertThat(form.getResponse().getStatus()).as(form.getResponse().getContentAsString()).isEqualTo(200);
        assertThat(form.getResponse().getContentAsString()).contains("2027-03-01").doesNotContain("2027-03-02", "2027-03-04", "2027-03-05");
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
