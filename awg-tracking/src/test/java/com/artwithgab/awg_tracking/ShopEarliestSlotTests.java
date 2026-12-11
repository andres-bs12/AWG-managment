package com.artwithgab.awg_tracking;

import com.artwithgab.awg_tracking.enums.CheckoutStatus;
import com.artwithgab.awg_tracking.model.OrderItem;
import com.artwithgab.awg_tracking.model.PaintingDay;
import com.artwithgab.awg_tracking.payment.StripeClient;
import com.artwithgab.awg_tracking.repository.OrderRepository;
import com.artwithgab.awg_tracking.repository.PaintingDayRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.MediaType;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MvcResult;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicInteger;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.multipart;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * The web shop paints an order in the earliest free painting slot and works out the handoff from there (owner,
 * 2026-12-11: «lo ponemos en el más temprano y lo calculamos desde ahí»). "Today" is Tue 24 Nov 2026: Wed 25 paints
 * 10:00-12:00 (2 ornaments), Thu 26 10:00-13:00 (3), and from Fri 27 the stall hours 12:00-19:00 (7). Post collects
 * Tue and Fri, first on Tue 1 Dec.
 */
@TestPropertySource(properties = {
        "awg.shop.enabled=true",
        "spring.datasource.url=jdbc:h2:mem:awgShopEarliest;MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE;DEFAULT_NULL_ORDERING=HIGH;DB_CLOSE_DELAY=-1"
})
class ShopEarliestSlotTests extends ApiTestSupport {
    private static final String THU = "2026-11-26";
    private static final String FRI = "2026-11-27";
    private static final String DEC_SAT = "2026-12-05";
    private static final byte[] JPEG = TestImages.jpeg();
    private static final AtomicInteger SESSION = new AtomicInteger();

    @MockitoBean
    StripeClient stripe;
    @Autowired
    OrderRepository orders;
    @Autowired
    PaintingDayRepository paintingDays;

    @BeforeEach
    void stripeOk() {
        when(stripe.isConfigured()).thenReturn(true);
        // A session id per checkout: the order keeps it and it is unique.
        when(stripe.createCheckoutSession(anyString(), anyString(), anyString(), anyList(), any()))
                .thenAnswer(call -> {
                    String id = "cs_test_earliest_" + SESSION.incrementAndGet();
                    return new StripeClient.Session(id, "https://checkout.stripe.test/" + id);
                });
        when(stripe.expireOrReconcile(anyString())).thenReturn("expired");
    }

    private static List<Map<String, Object>> shapes(boolean... withName) {
        List<Map<String, Object>> out = new ArrayList<>();
        for (boolean named : withName) out.add(Map.of("kind", "custom", "withName", named));
        return out;
    }

    private List<String> pickupDates(boolean... withName) throws Exception {
        MvcResult res = mvc.perform(withIp(post("/api/shop/pickup-days")).contentType(MediaType.APPLICATION_JSON)
                .content(json(Map.of("items", shapes(withName))))).andReturn();
        assertThat(res.getResponse().getStatus()).isEqualTo(200);
        return read(res, "$[*].date");
    }

    private MvcResult quote(boolean... withName) throws Exception {
        MvcResult res = mvc.perform(withIp(post("/api/shop/shipping-quote")).contentType(MediaType.APPLICATION_JSON)
                .content(json(Map.of("items", shapes(withName))))).andReturn();
        assertThat(res.getResponse().getStatus()).isEqualTo(200);
        return res;
    }

    /** A web checkout: pickup on {@code pickupDate}, or Post when it is null. One ornament per flag. */
    private MvcResult checkout(String email, String pickupDate, String expectedArrivalTo, boolean... withName) throws Exception {
        var req = multipart("/api/shop/checkout");
        List<Map<String, Object>> items = new ArrayList<>();
        for (int i = 0; i < withName.length; i++) {
            Map<String, Object> item = new HashMap<>(Map.of("kind", "custom", "size", "big", "withName", withName[i],
                    "color", "red", "finish", "shiny", "photos", List.of(Map.of("id", "p" + i, "name", "luna.jpg"))));
            if (withName[i]) item.put("backName", "LUNA");
            items.add(item);
            req.file(new MockMultipartFile("photo-p" + i, "luna.jpg", "image/jpeg", JPEG));
        }
        Map<String, Object> payload = new HashMap<>(Map.of("customerName", "Eva Gruber", "email", email, "phone", "+43 1 234",
                "acceptTerms", true, "items", items));
        if (pickupDate != null) {
            payload.putAll(Map.of("deliveryKind", "market", "deliveryDate", pickupDate, "pickupTime", "15:30"));
        } else {
            payload.put("address", Map.of("line1", "Hauptplatz 1", "city", "Linz", "postalCode", "4020"));
            payload.put("expectedArrivalTo", expectedArrivalTo);
        }
        req.file(new MockMultipartFile("payload", "", "application/json", json(payload).getBytes()));
        return mvc.perform(withIp(req)).andReturn();
    }

    private List<OrderItem> itemsOf(MvcResult checkout) throws Exception {
        assertThat(checkout.getResponse().getStatus()).as(checkout.getResponse().getContentAsString()).isEqualTo(200);
        return orders.findByCodeIgnoreCase(read(checkout, "$.orderCode")).orElseThrow().getOrderItems();
    }

    private static LocalDateTime at(String date, int hour, int minute) {
        return LocalDate.parse(date).atTime(hour, minute);
    }

    private void closePainting(String from, String to) {
        for (LocalDate date = LocalDate.parse(from); !date.isAfter(LocalDate.parse(to)); date = date.plusDays(1)) {
            var day = new PaintingDay();
            day.setDate(date);
            day.setOpen(false);
            paintingDays.save(day);
        }
    }

    @Test
    void aPickupOrderIsPaintedInTheEarliestSlotWhateverThePickupDay() throws Exception {
        // Pickup on Sat 5 Dec, eleven days away: painted tomorrow at the start of the painting hours, not on Fri 4 Dec.
        OrderItem item = itemsOf(checkout("eva@example.com", DEC_SAT, null, false)).getFirst();
        assertThat(item.getPaintStart()).isEqualTo(at(WED, 10, 0));
        assertThat(item.getPaintEnd()).isEqualTo(at(WED, 11, 0));
        assertThat(item.getHandoffDate()).isEqualTo(LocalDate.parse(DEC_SAT));
    }

    @Test
    void aPostOrderIsPaintedInTheEarliestSlotAndLeavesWithTheFirstCollectionAfterIt() throws Exception {
        MvcResult quote = quote(false);
        assertThat(this.<String>read(quote, "$.collectionDate")).isEqualTo("2026-12-01");
        assertThat(this.<String>read(quote, "$.arrivalFrom")).isEqualTo("2026-12-03");
        assertThat(this.<String>read(quote, "$.arrivalTo")).isEqualTo("2026-12-04");

        OrderItem item = itemsOf(checkout("eva@example.com", null, "2026-12-04", false)).getFirst();
        assertThat(item.getPaintStart()).isEqualTo(at(WED, 10, 0));
        assertThat(item.getHandoffDate()).isEqualTo(LocalDate.parse("2026-12-01"));
        assertThat(item.getArrivalTo()).isEqualTo(LocalDate.parse("2026-12-04"));
    }

    @Test
    void anUnpaidCheckoutHoldsItsHoursAndAFullDayMovesTheNextOrderToTheNextDay() throws Exception {
        // Wed 25 Nov holds two ornaments. Two checkouts that are still unpaid take both.
        MvcResult first = checkout("one@example.com", DEC_SAT, null, false);
        MvcResult second = checkout("two@example.com", DEC_SAT, null, false);
        assertThat(itemsOf(first).getFirst().getPaintStart()).isEqualTo(at(WED, 10, 0));
        assertThat(itemsOf(second).getFirst().getPaintStart()).isEqualTo(at(WED, 11, 0));
        assertThat(orders.findByCodeIgnoreCase(read(first, "$.orderCode")).orElseThrow().getCheckoutStatus())
                .isEqualTo(CheckoutStatus.PENDING);

        // The third order finds Wednesday full and is painted on Thursday.
        assertThat(itemsOf(checkout("three@example.com", DEC_SAT, null, false)).getFirst().getPaintStart())
                .isEqualTo(at(THU, 10, 0));
    }

    @Test
    void ornamentsOfOneOrderFillTheEarliestDayAndRunOverToTheNext() throws Exception {
        // Three ornaments, one with a name (75 min, planned first): Wed 10:00-11:15, then nothing else fits before
        // 12:00, so the other two are painted on Thu at 10:00 and 11:00.
        List<OrderItem> items = itemsOf(checkout("eva@example.com", DEC_SAT, null, true, false, false));
        assertThat(items).extracting(OrderItem::getPaintStart)
                .containsExactlyInAnyOrder(at(WED, 10, 0), at(THU, 10, 0), at(THU, 11, 0));
        assertThat(items).filteredOn(OrderItem::isWithName).singleElement()
                .satisfies(named -> assertThat(named.getPaintEnd()).isEqualTo(at(WED, 11, 15)));
    }

    @Test
    void aCheckoutLeftUnpaidGivesItsEarlySlotBack() throws Exception {
        MvcResult left = checkout("one@example.com", DEC_SAT, null, false);
        assertThat(itemsOf(left).getFirst().getPaintStart()).isEqualTo(at(WED, 10, 0));
        String code = read(left, "$.orderCode");
        mvc.perform(withIp(post("/api/shop/checkout/" + code + "/abandon")).header("X-Form-Token", this.<String>read(left, "$.formToken")))
                .andExpect(status().isNoContent());
        assertThat(orders.findByCodeIgnoreCase(code)).isEmpty();

        // The next order gets the same first slot: no hole stays behind.
        assertThat(itemsOf(checkout("two@example.com", DEC_SAT, null, false)).getFirst().getPaintStart())
                .isEqualTo(at(WED, 10, 0));
    }

    @Test
    void aShorterOrnamentFillsAnEarlierGapAndThePickupWaitsForTheLastSession() throws Exception {
        // A stall opens on Thu 26 Nov too, so Thursday could be a pickup day. Wed 25 Nov has one hour left
        // (11:00-12:00): the named ornament (75 min, planned first) goes to Thursday, the plain one fills Wednesday.
        // The last session is on Thursday, so pickups start on Fri 27 Nov, and checkout agrees.
        String staff = login();
        mvc.perform(post("/api/markets").header("Authorization", bearer(staff)).contentType(MediaType.APPLICATION_JSON)
                        .content(json(MarketApiTests.marketBody("Thursday stall", THU, 12, 19))))
                .andExpect(status().isOk());
        saleOk(staff, customItem(false, WED, 10.0, 11.0, "market", dayId(staff, SAT), 14.0));

        assertThat(pickupDates(false)).first().isEqualTo(THU);
        assertThat(pickupDates(true, false)).first().isEqualTo(FRI);
        MvcResult tooEarly = checkout("eva@example.com", THU, null, true, false);
        assertThat(tooEarly.getResponse().getStatus()).isEqualTo(409);
        assertThat(this.<String>read(tooEarly, "$.code")).isEqualTo("DAY_FULL");

        List<OrderItem> items = itemsOf(checkout("eva@example.com", FRI, null, false, true));
        assertThat(items).filteredOn(OrderItem::isWithName).singleElement()
                .satisfies(named -> assertThat(named.getPaintStart()).isEqualTo(at(THU, 12, 0)));
        assertThat(items).filteredOn(item -> !item.isWithName()).singleElement()
                .satisfies(plain -> assertThat(plain.getPaintStart()).isEqualTo(at(WED, 11, 0)));
    }

    @Test
    void theShopKeepsToThePaintingHoursEvenWhenTheDayHasASlotLeftByCount() throws Exception {
        // Wed 25 Nov holds two ornaments in 10:00-12:00. A stall sale sits at 10:30-11:30: one slot is left by
        // count, but no hour inside the painting hours. Staff may go after hours; the web shop moves to Thursday.
        String staff = login();
        saleOk(staff, customItem(false, WED, 10.5, 11.5, "market", dayId(staff, SAT), 14.0));
        assertThat(itemsOf(checkout("eva@example.com", DEC_SAT, null, false)).getFirst().getPaintStart())
                .isEqualTo(at(THU, 10, 0));
    }

    @Test
    void pickupDaysStartAfterTheEarliestPaintingDayAndCheckoutAgrees() throws Exception {
        // Painted on Wed 25 Nov at the earliest: the first stall day after it is Fri 27 Nov.
        assertThat(pickupDates(false)).first().isEqualTo(FRI);

        // With Wednesday and Thursday closed, painting starts on Fri 27 Nov and pickups on Sat 28 Nov.
        closePainting(WED, THU);
        assertThat(pickupDates(false)).first().isEqualTo(SAT);
        MvcResult tooEarly = checkout("eva@example.com", FRI, null, false);
        assertThat(tooEarly.getResponse().getStatus()).isEqualTo(409);
        assertThat(this.<String>read(tooEarly, "$.code")).isEqualTo("DAY_FULL");
        assertThat(itemsOf(checkout("eva@example.com", SAT, null, false)).getFirst().getPaintStart())
                .isEqualTo(at(FRI, 12, 0));
    }

    @Test
    void aPickupDayStaysOnOfferWhenTheWeekBeforeItIsClosed() throws Exception {
        // No painting from Sat 28 Nov to Fri 4 Dec. The ornament is painted before that week, so Sat 5 Dec is
        // still a pickup day (it was hidden while the shop only looked at the week before the pickup).
        closePainting(SAT, "2026-12-04");
        assertThat(pickupDates(false)).contains(FRI, DEC_SAT);
        assertThat(itemsOf(checkout("eva@example.com", DEC_SAT, null, false)).getFirst().getPaintStart())
                .isEqualTo(at(WED, 10, 0));
    }

    @Test
    void postStillStopsAtTheLastCollectionThatArrivesInTime() throws Exception {
        // Painting only opens again on Thu 17 Dec: the parcel leaves on Fri 18 Dec and arrives by Wed 23 Dec.
        closePainting(WED, "2026-12-16");
        MvcResult lastChance = quote(false);
        assertThat(this.<Boolean>read(lastChance, "$.available")).isTrue();
        assertThat(this.<String>read(lastChance, "$.collectionDate")).isEqualTo("2026-12-18");
        assertThat(this.<String>read(lastChance, "$.arrivalTo")).isEqualTo("2026-12-23");
        assertThat(itemsOf(checkout("eva@example.com", null, "2026-12-23", false)).getFirst().getPaintStart().toLocalDate())
                .isEqualTo(LocalDate.parse("2026-12-17"));

        // One day later the earliest slot is Fri 18 Dec, after the last collection: no Post shipping any more.
        closePainting("2026-12-17", "2026-12-17");
        assertThat(this.<Boolean>read(quote(false), "$.available")).isFalse();
        MvcResult refused = checkout("late@example.com", null, "2026-12-23", false);
        assertThat(refused.getResponse().getStatus()).isEqualTo(409);
        assertThat(this.<String>read(refused, "$.code")).isEqualTo("SHIPPING_UNAVAILABLE");
    }
}
