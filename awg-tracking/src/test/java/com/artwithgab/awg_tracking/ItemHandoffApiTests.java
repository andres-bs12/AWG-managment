package com.artwithgab.awg_tracking;

import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.ResultActions;

import java.util.Map;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * Owner, 29 Nov 2026: staff change the handoff day of one ornament, a session placed by hand may end right at
 * the pickup hour, and a Post ornament may be painted on the day its parcel leaves.
 */
class ItemHandoffApiTests extends ApiTestSupport {
    private static final Map<String, String> LINZ = Map.of("line1", "Hauptplatz 1", "postalCode", "4020", "city", "Linz");
    private static final String FRI = "2026-11-27";

    private String firstItem(String token, String orderId) throws Exception {
        return read(bundle(token, orderId).andReturn(), "$.items[0].id");
    }

    private ResultActions bundle(String token, String orderId) throws Exception {
        return mvc.perform(get("/api/orders/" + orderId + "/bundle").header("Authorization", bearer(token))).andExpect(status().isOk());
    }

    private ResultActions handoff(String token, String orderId, String itemId, Map<String, Object> body) throws Exception {
        return mvc.perform(patch("/api/orders/" + orderId + "/items/" + itemId + "/handoff").header("Authorization", bearer(token))
                .contentType(MediaType.APPLICATION_JSON).content(json(body)));
    }

    private ResultActions move(String token, String itemId, String date, double start) throws Exception {
        return mvc.perform(patch("/api/agenda/blocks/" + itemId).header("Authorization", bearer(token))
                .contentType(MediaType.APPLICATION_JSON).content(json(Map.of("date", date, "startHour", start))));
    }

    private Map<String, Object> customPost(String date, double start) {
        var item = customItem(false, date, start, start + 1, "post", null, null);
        item.put("address", LINZ);
        return item;
    }

    @Test
    void aMarketPickupMovesToAnotherDayAndHourAndTheDeliveriesFollow() throws Exception {
        String token = login();
        String sat = dayId(token, SAT), sun = dayId(token, SUN);
        String order = saleOk(token, customItem(false, TUE, 10.0, 11.0, "market", sat, 14.0));
        String item = firstItem(token, order);

        handoff(token, order, item, Map.of("marketDayId", sun, "pickupHour", 16.0)).andExpect(status().isNoContent());

        bundle(token, order)
                .andExpect(jsonPath("$.items[0].delivery.marketDayId").value(sun))
                .andExpect(jsonPath("$.items[0].delivery.deliveryDate").value(SUN))
                .andExpect(jsonPath("$.items[0].delivery.pickupHour").value(16.0));
        mvc.perform(get("/api/agenda/days/" + SUN).header("Authorization", bearer(token)))
                .andExpect(jsonPath("$.deliveries[0].orderId").value(order))
                .andExpect(jsonPath("$.deliveries[0].timeLabel").value("16:00"));
        mvc.perform(get("/api/agenda/days/" + SAT).header("Authorization", bearer(token)))
                .andExpect(jsonPath("$.deliveries.length()").value(0));
        // The paint session was not touched.
        bundle(token, order).andExpect(jsonPath("$.blocks[0].startHour").value(10.0));
    }

    @Test
    void aPickupThatWouldComeBeforeThePaintingIsRefusedAndChangesNothing() throws Exception {
        String token = login();
        String fri = dayId(token, FRI), sat = dayId(token, SAT);
        String order = saleOk(token, customItem(false, SAT, 13.0, 14.0, "market", sat, 16.0));
        String item = firstItem(token, order);

        // A day before the painting, and the same day before the session ends.
        handoff(token, order, item, Map.of("marketDayId", fri, "pickupHour", 16.0))
                .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("PAINT_AFTER_HANDOFF"));
        handoff(token, order, item, Map.of("marketDayId", sat, "pickupHour", 13.5))
                .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("PAINT_AFTER_HANDOFF"))
                .andExpect(jsonPath("$.message").value(org.hamcrest.Matchers.containsString("until 14:00")));
        bundle(token, order).andExpect(jsonPath("$.items[0].delivery.pickupHour").value(16.0));

        // Right when the session ends is fine: staff decide that by hand.
        handoff(token, order, item, Map.of("marketDayId", sat, "pickupHour", 14.0)).andExpect(status().isNoContent());
        bundle(token, order).andExpect(jsonPath("$.items[0].delivery.pickupHour").value(14.0));

        // Once painted, any open market day works, also one before the old paint date.
        mvc.perform(patch("/api/orders/" + order + "/items/" + item + "/status").header("Authorization", bearer(token))
                .contentType(MediaType.APPLICATION_JSON).content(json(Map.of("status", "finished")))).andExpect(status().isNoContent());
        handoff(token, order, item, Map.of("marketDayId", fri, "pickupHour", 12.0)).andExpect(status().isNoContent());
        bundle(token, order).andExpect(jsonPath("$.items[0].delivery.deliveryDate").value(FRI));
    }

    @Test
    void wrongDaysHoursAndHandedOverOrnamentsAreRefused() throws Exception {
        String token = login();
        String sat = dayId(token, SAT);
        String order = saleOk(token, customItem(false, TUE, 10.0, 11.0, "market", sat, 14.0));
        String item = firstItem(token, order);

        handoff(token, order, item, Map.of("pickupHour", 14.0))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.field").value("marketDayId"));
        // A home painting day is not a pickup place.
        handoff(token, order, item, Map.of("marketDayId", dayId(token, TUE), "pickupHour", 11.0))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.field").value("marketDayId"));
        handoff(token, order, item, Map.of("marketDayId", sat))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.field").value("pickupHour"));
        handoff(token, order, item, Map.of("marketDayId", sat, "pickupHour", 19.0))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.field").value("pickupHour"));
        handoff(token, order, item, Map.of("marketDayId", sat, "pickupHour", 11.0))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.field").value("pickupHour"));
        handoff(token, order, "00000000-0000-0000-0000-000000000000", Map.of("marketDayId", sat, "pickupHour", 15.0))
                .andExpect(status().isNotFound());
        mvc.perform(patch("/api/orders/" + order + "/items/" + item + "/handoff")
                        .contentType(MediaType.APPLICATION_JSON).content(json(Map.of("marketDayId", sat, "pickupHour", 15.0))))
                .andExpect(status().isUnauthorized());

        mvc.perform(patch("/api/orders/" + order + "/items/" + item + "/status").header("Authorization", bearer(token))
                .contentType(MediaType.APPLICATION_JSON).content(json(Map.of("status", "finished")))).andExpect(status().isNoContent());
        mvc.perform(patch("/api/orders/" + order + "/handed-over").header("Authorization", bearer(token))
                .contentType(MediaType.APPLICATION_JSON).content(json(Map.of("handedOver", true)))).andExpect(status().isNoContent());
        handoff(token, order, item, Map.of("marketDayId", sat, "pickupHour", 15.0))
                .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("ALREADY_HANDED_OVER"));
        bundle(token, order).andExpect(jsonPath("$.items[0].delivery.pickupHour").value(14.0));
    }

    @Test
    void thePostDayMovesTheWholeParcelAndItsArrival() throws Exception {
        String token = login();
        MvcResult sold = sale(token, customPost(TUE, 10.0), customPost(WED, 10.0));
        org.assertj.core.api.Assertions.assertThat(sold.getResponse().getStatus()).as(sold.getResponse().getContentAsString()).isEqualTo(201);
        String order = read(sold, "$.id");
        String item = firstItem(token, order);
        bundle(token, order)
                .andExpect(jsonPath("$.items[0].delivery.deliveryDate").value("2026-12-01"))
                .andExpect(jsonPath("$.items[1].delivery.deliveryDate").value("2026-12-01"));

        // By hand any working day works (owner, 1 Dec): Saturday and the 8 Dec holiday do not.
        handoff(token, order, item, Map.of("postDate", "2026-12-05"))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.field").value("postDate"))
                .andExpect(jsonPath("$.message").value("The Post does not take parcels on that day."));
        handoff(token, order, item, Map.of("postDate", "2026-12-08"))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.field").value("postDate"));
        handoff(token, order, item, Map.of()).andExpect(status().isBadRequest()).andExpect(jsonPath("$.field").value("postDate"));
        // Wednesday is not a collection day, but staff may take the parcel to the Post office.
        handoff(token, order, item, Map.of("postDate", "2026-12-02")).andExpect(status().isNoContent());
        bundle(token, order)
                .andExpect(jsonPath("$.items[1].delivery.deliveryDate").value("2026-12-02"))
                .andExpect(jsonPath("$.items[1].delivery.arrivalFrom").value("2026-12-04"))
                .andExpect(jsonPath("$.items[1].delivery.arrivalTo").value("2026-12-07"));
        // Monday 7 Dec: the 8 Dec holiday does not count as a transit day.
        handoff(token, order, item, Map.of("postDate", "2026-12-07")).andExpect(status().isNoContent());
        bundle(token, order)
                .andExpect(jsonPath("$.items[0].delivery.arrivalFrom").value("2026-12-10"))
                .andExpect(jsonPath("$.items[0].delivery.arrivalTo").value("2026-12-11"));
        handoff(token, order, item, Map.of("postDate", "2026-12-04")).andExpect(status().isNoContent());
        bundle(token, order)
                .andExpect(jsonPath("$.items[0].delivery.deliveryDate").value("2026-12-04"))
                .andExpect(jsonPath("$.items[1].delivery.deliveryDate").value("2026-12-04"))
                .andExpect(jsonPath("$.items[0].delivery.arrivalFrom").value("2026-12-09"))
                .andExpect(jsonPath("$.items[1].delivery.arrivalFrom").value("2026-12-09"));

        // A parcel cannot leave before its last ornament is painted.
        String later = saleOk(token, customPost("2026-12-02", 10.0));
        handoff(token, later, firstItem(token, later), Map.of("postDate", "2026-12-01"))
                .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("PAINT_AFTER_HANDOFF"));
    }

    @Test
    void aSessionMayEndAtThePickupHourAndAPostOrnamentMayBePaintedOnPostDayByHand() throws Exception {
        String token = login();
        String sat = dayId(token, SAT);
        String pickup = saleOk(token, customItem(false, SAT, 12.0, 13.0, "market", sat, 15.0));
        String pickupItem = firstItem(token, pickup);
        // 14:00-15:00 with pickup at 15:00: allowed by hand. Past the pickup hour is not.
        move(token, pickupItem, SAT, 14.0).andExpect(status().isNoContent());
        move(token, pickupItem, SAT, 14.25).andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.message").value("This session must finish by pickup at 15:00"));
        // A new sale may also end its session exactly at the pickup hour.
        MvcResult tight = sale(token, customItem(false, SAT, 16.0, 17.0, "market", sat, 17.0));
        org.assertj.core.api.Assertions.assertThat(tight.getResponse().getStatus())
                .as(tight.getResponse().getContentAsString()).isEqualTo(201);

        String post = saleOk(token, customPost(TUE, 11.0));
        String postItem = firstItem(token, post);
        bundle(token, post).andExpect(jsonPath("$.items[0].delivery.deliveryDate").value("2026-12-01"));
        // Tuesday 1 Dec is the Post day: Gaby can paint it that morning, but not the day after.
        move(token, postItem, "2026-12-01", 10.0).andExpect(status().isNoContent());
        bundle(token, post).andExpect(jsonPath("$.blocks[0].startHour").value(10.0));
        move(token, postItem, "2026-12-02", 10.0).andExpect(status().isBadRequest());
    }

    // ---- switching between market pickup and Post (owner, 1 Dec 2026) -------------------------

    @org.springframework.beans.factory.annotation.Autowired
    private com.artwithgab.awg_tracking.repository.OrderRepository orders;

    @Test
    void aPickupBecomesPostAndJoinsTheParcelOfTheOrder() throws Exception {
        String token = login();
        String sat = dayId(token, SAT);
        String order = saleOk(token, customItem(false, TUE, 10.0, 11.0, "market", sat, 14.0), customPost(WED, 10.0));
        bundle(token, order).andExpect(jsonPath("$.items[0].delivery.kind").value("market"));
        String pickupItem = firstItem(token, order);

        handoff(token, order, pickupItem, Map.of("postDate", "2026-12-04")).andExpect(status().isNoContent());
        bundle(token, order)
                .andExpect(jsonPath("$.items[0].delivery.kind").value("post"))
                .andExpect(jsonPath("$.items[1].delivery.kind").value("post"))
                .andExpect(jsonPath("$.items[0].delivery.pickupHour").doesNotExist())
                .andExpect(jsonPath("$.items[0].delivery.marketName").doesNotExist())
                .andExpect(jsonPath("$.items[0].delivery.deliveryDate").value("2026-12-04"))
                .andExpect(jsonPath("$.items[1].delivery.deliveryDate").value("2026-12-04"))
                .andExpect(jsonPath("$.items[0].delivery.arrivalFrom").value("2026-12-09"))
                .andExpect(jsonPath("$.items[1].delivery.arrivalFrom").value("2026-12-09"));
        // The old pickup day no longer lists it; the Post day does.
        mvc.perform(get("/api/agenda/days/" + SAT).header("Authorization", bearer(token)))
                .andExpect(jsonPath("$.deliveries.length()").value(0));
        mvc.perform(get("/api/agenda/days/2026-12-04").header("Authorization", bearer(token)))
                .andExpect(jsonPath("$.deliveries.length()").value(2))
                .andExpect(jsonPath("$.deliveries[0].deliveryKind").value("post"));
    }

    @Test
    void aPickupLeftOnAPastDayGoesByPostAndItsSessionMovesToToday() throws Exception {
        String token = login();
        String order = saleOk(token, customItem(false, TUE, 11.0, 12.0, "market", dayId(token, SAT), 14.0));
        String item = firstItem(token, order);
        // As in production on 1 Dec: pickup on a market day that has passed and the session left on an earlier day.
        var stored = orders.findById(java.util.UUID.fromString(order)).orElseThrow().getOrderItems().getFirst();
        stored.setHandoffDay(null);
        stored.setHandoffDate(java.time.LocalDate.parse("2026-11-22"));
        stored.setPaintStart(java.time.LocalDateTime.parse("2026-11-21T10:00"));
        stored.setPaintEnd(java.time.LocalDateTime.parse("2026-11-21T11:00"));
        orders.flush();

        // Neither the session nor a pickup can be placed after the passed pickup ...
        move(token, item, TUE, 10.0).andExpect(status().isBadRequest());
        // ... but the ornament can go by Post tomorrow (a Wednesday), and then be painted today.
        handoff(token, order, item, Map.of("postDate", WED)).andExpect(status().isNoContent());
        move(token, item, TUE, 10.0).andExpect(status().isNoContent());
        bundle(token, order)
                .andExpect(jsonPath("$.items[0].delivery.kind").value("post"))
                .andExpect(jsonPath("$.items[0].delivery.deliveryDate").value(WED))
                .andExpect(jsonPath("$.items[0].delivery.arrivalFrom").value("2026-11-27"))
                .andExpect(jsonPath("$.items[0].delivery.arrivalTo").value("2026-11-30"))
                .andExpect(jsonPath("$.blocks[0].startHour").value(10.0));
    }

    @Test
    void aSessionStartedOnAPastDayAndNeverFinishedMovesToToday() throws Exception {
        String token = login();
        String order = saleOk(token, customPost(TUE, 10.0));
        String item = firstItem(token, order);
        var stored = orders.findById(java.util.UUID.fromString(order)).orElseThrow().getOrderItems().getFirst();
        stored.setProductionStatus(com.artwithgab.awg_tracking.enums.ProductionStatus.IN_PROGRESS);
        orders.flush();
        // Being painted today: it keeps its day and start.
        move(token, item, TUE, 11.0).andExpect(status().isConflict());

        // Started on an earlier day and never marked Ready: it is re-planned like a session that never started.
        stored.setPaintStart(java.time.LocalDateTime.parse("2026-11-21T10:00"));
        stored.setPaintEnd(java.time.LocalDateTime.parse("2026-11-21T11:00"));
        orders.flush();
        move(token, item, TUE, 11.0).andExpect(status().isNoContent());
        bundle(token, order)
                .andExpect(jsonPath("$.blocks[0].startHour").value(11.0))
                .andExpect(jsonPath("$.blocks[0].status").value("in_progress"));
    }

    @Test
    void aPostOrnamentBecomesAPickupAndTheRestOfTheParcelStaysPost() throws Exception {
        String token = login();
        String sat = dayId(token, SAT);
        String order = saleOk(token, customPost(TUE, 10.0), customPost(WED, 10.0));
        String item = firstItem(token, order);

        handoff(token, order, item, Map.of("marketDayId", sat, "postDate", "2026-12-04"))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("VALIDATION"));
        handoff(token, order, item, Map.of("marketDayId", sat))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.field").value("pickupHour"));
        handoff(token, order, item, Map.of("marketDayId", sat, "pickupHour", 15.0)).andExpect(status().isNoContent());
        bundle(token, order)
                .andExpect(jsonPath("$.items[0].delivery.kind").value("market"))
                .andExpect(jsonPath("$.items[0].delivery.marketDayId").value(sat))
                .andExpect(jsonPath("$.items[0].delivery.pickupHour").value(15.0))
                .andExpect(jsonPath("$.items[0].delivery.arrivalFrom").doesNotExist())
                .andExpect(jsonPath("$.items[1].delivery.kind").value("post"))
                .andExpect(jsonPath("$.items[1].delivery.deliveryDate").value("2026-12-01"));
        mvc.perform(get("/api/agenda/days/" + SAT).header("Authorization", bearer(token)))
                .andExpect(jsonPath("$.deliveries.length()").value(1))
                .andExpect(jsonPath("$.deliveries[0].timeLabel").value("15:00"));
    }

    @Test
    void aFinishedPieceGoesByPostOnlyWithAPersonalisedPostOrnament() throws Exception {
        String token = login();
        String sat = dayId(token, SAT);
        String order = saleOk(token, customItem(false, TUE, 10.0, 11.0, "market", sat, 14.0), finishedItem());
        String custom = read(bundle(token, order).andReturn(), "$.items[0].id");
        String finished = read(bundle(token, order).andReturn(), "$.items[1].id");

        handoff(token, order, finished, Map.of("postDate", "2026-12-04"))
                .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("SHIPPING_NEEDS_CUSTOM"));
        handoff(token, order, custom, Map.of("postDate", "2026-12-04")).andExpect(status().isNoContent());
        handoff(token, order, finished, Map.of("postDate", "2026-12-04")).andExpect(status().isNoContent());
        bundle(token, order).andExpect(jsonPath("$.items[1].delivery.kind").value("post"));
        // The personalised ornament cannot leave a finished piece alone in the parcel.
        handoff(token, order, custom, Map.of("marketDayId", sat, "pickupHour", 15.0))
                .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("SHIPPING_NEEDS_CUSTOM"));
    }

    @Test
    void viennaDeliveriesStayFixed() throws Exception {
        String token = login();
        String order = legacyViennaOrder(token, 10.0, false);
        handoff(token, order, firstItem(token, order), Map.of("postDate", "2026-12-04"))
                .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("HANDOFF_FIXED"));
    }
}
