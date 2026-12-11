package com.artwithgab.awg_tracking;

import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;

import java.util.LinkedHashMap;
import java.util.Map;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * A painting day holds a number of ornaments, not hours (owner, 2026-12-11): while it has a slot free, a session
 * is placed even when it no longer fits inside the painting hours. Today the hours still count.
 * The test clock is Tuesday 09:00; Tuesday paints 10–13 (3 slots), Wednesday 10–12 (2 slots).
 */
class SlotsByCountApiTests extends ApiTestSupport {

    private org.springframework.test.web.servlet.ResultActions capacity(String token, String date, double hours, Double beforeHour) throws Exception {
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("date", date);
        body.put("durationHours", hours);
        if (beforeHour != null) body.put("beforeHour", beforeHour);
        return mvc.perform(post("/api/agenda/capacity").header("Authorization", bearer(token))
                .contentType(MediaType.APPLICATION_JSON).content(json(body))).andExpect(status().isOk());
    }

    @Test
    void aGapInsideThePaintingHoursComesFirst() throws Exception {
        String token = login();
        capacity(token, WED, 1, null).andExpect(jsonPath("$.ok").value(true))
                .andExpect(jsonPath("$.slot.startHour").value(10.0)).andExpect(jsonPath("$.slot.endHour").value(11.0));
    }

    @Test
    void aDayWithASlotLeftTakesASessionThatNoLongerFitsItsHours() throws Exception {
        String token = login();
        String sat = dayId(token, SAT);
        // A name makes the first session 75 minutes: 45 minutes are left of Wednesday's two hours.
        saleOk(token, customItem(true, WED, 10.0, 11.25, "market", sat, 14.0));
        capacity(token, WED, 1, null).andExpect(jsonPath("$.ok").value(true))
                .andExpect(jsonPath("$.slot.startHour").value(11.25)).andExpect(jsonPath("$.slot.endHour").value(12.25));
        // The sale takes that slot as answered.
        saleOk(token, customItem(false, WED, 11.25, 12.25, "market", sat, 14.0));
        // Two of two: the count is the limit, whatever the hours.
        capacity(token, WED, 1, null).andExpect(jsonPath("$.ok").value(false))
                .andExpect(jsonPath("$.message").value("Daily painting limit reached."));
    }

    @Test
    void todayASessionStillEndsInsideThePaintingHours() throws Exception {
        String token = login();
        String sat = dayId(token, SAT);
        saleOk(token, customItem(true, TUE, 10.0, 11.25, "market", sat, 14.0));
        saleOk(token, customItem(true, TUE, 11.25, 12.5, "market", sat, 14.0));
        // Two of three, but only half an hour of today's painting is left.
        capacity(token, TUE, 1, null).andExpect(jsonPath("$.ok").value(false));
        org.assertj.core.api.Assertions.assertThat(
                sale(token, customItem(false, TUE, 12.5, 13.5, "market", sat, 14.0)).getResponse().getStatus()).isEqualTo(400);
    }

    @Test
    void aFullOrClosedDayKeepsToItsHours() throws Exception {
        String token = login();
        String sat = dayId(token, SAT);
        saleOk(token, customItem(false, WED, 10.0, 11.0, "market", sat, 14.0));
        saleOk(token, customItem(false, WED, 11.0, 12.0, "market", sat, 14.0));
        // Two of two: a third after the hours is not "one more by count".
        org.assertj.core.api.Assertions.assertThat(
                sale(token, customItem(false, WED, 12.0, 13.0, "market", sat, 14.0)).getResponse().getStatus()).isEqualTo(400);
        // Painting switched off: nothing after its hours either.
        mvc.perform(patch("/api/painting-days/2026-11-26").header("Authorization", bearer(token))
                        .contentType(MediaType.APPLICATION_JSON).content(json(Map.of("open", false))))
                .andExpect(status().isOk());
        capacity(token, "2026-11-26", 1, null).andExpect(jsonPath("$.ok").value(false));
        org.assertj.core.api.Assertions.assertThat(
                sale(token, customItem(false, "2026-11-26", 13.0, 14.0, "market", sat, 14.0)).getResponse().getStatus()).isEqualTo(400);
    }

    @Test
    void theWebShopAndMakeRoomKeepToThePaintingHours() throws Exception {
        String token = login();
        saleOk(token, customItem(true, WED, 10.0, 11.25, "market", dayId(token, SAT), 14.0));
        // Make room looks for time inside the hours: 45 minutes are left, so an hour has to be freed by moving.
        mvc.perform(post("/api/agenda/make-room").header("Authorization", bearer(token)).header("Idempotency-Key", "slots-by-count-1")
                        .contentType(MediaType.APPLICATION_JSON).content(json(Map.of("date", WED, "minutes", 60))))
                .andExpect(status().isOk()).andExpect(jsonPath("$.moved.length()").value(1));
    }

    @Test
    void aSessionAfterTheHoursDoesNotBlockEditingTheMarket() throws Exception {
        String token = login();
        // A stall that opens first on Saturday decides the painting hours there: 10:00-18:00.
        var created = mvc.perform(post("/api/markets").header("Authorization", bearer(token))
                        .contentType(MediaType.APPLICATION_JSON).content(json(MarketApiTests.marketBody("Zeta Stall", SAT, 10, 18))))
                .andExpect(status().isOk()).andReturn();
        String zeta = read(created, "$.market.id");
        // By count the day still has room: this session ends after the painting hours.
        saleOk(token, customItem(false, SAT, 18.0, 19.0, "market", dayId(token, SUN), 15.0));
        var same = new java.util.HashMap<>(MarketApiTests.marketBody("Zeta Stall renamed", SAT, 10, 18));
        same.put("id", zeta);
        mvc.perform(post("/api/markets").header("Authorization", bearer(token))
                        .contentType(MediaType.APPLICATION_JSON).content(json(same)))
                .andExpect(status().isOk());
        // Longer hours are fine too; an earlier close is refused: the late session would sit even further outside.
        var longer = new java.util.HashMap<>(MarketApiTests.marketBody("Zeta Stall renamed", SAT, 10, 19));
        longer.put("id", zeta);
        mvc.perform(post("/api/markets").header("Authorization", bearer(token))
                        .contentType(MediaType.APPLICATION_JSON).content(json(longer)))
                .andExpect(status().isOk());
        var earlier = new java.util.HashMap<>(MarketApiTests.marketBody("Zeta Stall renamed", SAT, 10, 17));
        earlier.put("id", zeta);
        mvc.perform(post("/api/markets").header("Authorization", bearer(token))
                        .contentType(MediaType.APPLICATION_JSON).content(json(earlier)))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.message").value(org.hamcrest.Matchers.containsString("a paint session sits outside 10:00–17:00")));
        // Hours that would push a session inside them out are still refused.
        saleOk(token, customItem(false, SAT, 10.0, 11.0, "market", dayId(token, SUN), 15.0));
        var narrow = new java.util.HashMap<>(MarketApiTests.marketBody("Zeta Stall renamed", SAT, 11, 19));
        narrow.put("id", zeta);
        mvc.perform(post("/api/markets").header("Authorization", bearer(token))
                        .contentType(MediaType.APPLICATION_JSON).content(json(narrow)))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.message").value(org.hamcrest.Matchers.containsString("a paint session sits outside 11:00–19:00")));
    }

    @Test
    void aPickupThatSameDayStillBoundsTheSession() throws Exception {
        String token = login();
        saleOk(token, customItem(true, WED, 10.0, 11.25, "market", dayId(token, SAT), 14.0));
        // Ready by 12:00 is not possible: the next session would end at 12:15.
        capacity(token, WED, 1, 12.0).andExpect(jsonPath("$.ok").value(false));
        capacity(token, WED, 1, 12.25).andExpect(jsonPath("$.ok").value(true))
                .andExpect(jsonPath("$.slot.endHour").value(12.25));
    }

    @Test
    void aSessionMovesToALaterDayAfterItsHours() throws Exception {
        String token = login();
        String sat = dayId(token, SAT);
        saleOk(token, customItem(true, WED, 10.0, 11.25, "market", sat, 14.0));
        String orderId = saleOk(token, customItem(false, TUE, 10.0, 11.0, "market", sat, 14.0));
        String block = read(mvc.perform(get("/api/agenda/days/" + TUE).header("Authorization", bearer(token)))
                .andExpect(jsonPath("$.slots[0].order.id").value(orderId)).andReturn(), "$.slots[0].block.id");
        mvc.perform(patch("/api/agenda/blocks/" + block).header("Authorization", bearer(token))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json(Map.of("date", WED, "startHour", 11.25))))
                .andExpect(status().is2xxSuccessful());
        // Back to today it has to fit the hours again.
        mvc.perform(patch("/api/agenda/blocks/" + block).header("Authorization", bearer(token))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json(Map.of("date", TUE, "startHour", 12.5))))
                .andExpect(status().isBadRequest());
    }

    @Test
    void aSessionDoesNotMoveAfterTheHoursOfAFullOrClosedDay() throws Exception {
        String token = login();
        String sat = dayId(token, SAT);
        saleOk(token, customItem(false, WED, 10.0, 11.0, "market", sat, 14.0));
        saleOk(token, customItem(false, WED, 11.0, 12.0, "market", sat, 14.0));
        String orderId = saleOk(token, customItem(false, TUE, 10.0, 11.0, "market", sat, 14.0));
        String block = read(mvc.perform(get("/api/agenda/days/" + TUE).header("Authorization", bearer(token)))
                .andExpect(jsonPath("$.slots[0].order.id").value(orderId)).andReturn(), "$.slots[0].block.id");
        // Wednesday has two of two: the time after its hours is not one more slot.
        mvc.perform(patch("/api/agenda/blocks/" + block).header("Authorization", bearer(token))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json(Map.of("date", WED, "startHour", 12.0))))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.message").value("Daily painting limit reached."));
        // Thursday is switched off.
        mvc.perform(patch("/api/painting-days/2026-11-26").header("Authorization", bearer(token))
                        .contentType(MediaType.APPLICATION_JSON).content(json(Map.of("open", false))))
                .andExpect(status().isOk());
        mvc.perform(patch("/api/agenda/blocks/" + block).header("Authorization", bearer(token))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json(Map.of("date", "2026-11-26", "startHour", 13.0))))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.message").value("Painting is closed on this day."));
    }
}
