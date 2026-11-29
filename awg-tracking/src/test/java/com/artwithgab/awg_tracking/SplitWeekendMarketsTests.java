package com.artwithgab.awg_tracking;

import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.web.servlet.MvcResult;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

/**
 * Weekend 27–29 Nov 2026 as it is in production: Andres sells at Kurpark Baden while Gaby paints only at
 * FRANCIS. Same markets, days and hours as prod. A personalised piece sold at Baden can never be painted and
 * handed over at Baden today (Gaby is not there), but for any later day it can: it is painted at FRANCIS and
 * carried to Baden before it opens (owner, 2026-11-29). At FRANCIS same-day painting and pickup keeps working.
 */
@TestPropertySource(properties = {
        "awg.test.clock=2026-11-27T08:00:00Z", // Fri 27 Nov, 09:00 Vienna
        "spring.datasource.url=jdbc:h2:mem:awgSplitWeekend;MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE;DB_CLOSE_DELAY=-1"
})
class SplitWeekendMarketsTests extends SplitWeekendSupport {
    @Test
    void splitWeekendNeedsGabyPaintsAtFrancisOnFridayAndThenBlocksTodayAtBaden() throws Exception {
        String staff = login();
        Stall[] stalls = prodWeekend(staff);
        Stall baden = stalls[0];
        Stall francis = stalls[1];

        // 1. As production is now ("Gaby paints at" = Automatic): the earliest stall wins.
        //    Friday Baden opens 14:30, FRANCIS 15:00, so the app believes Gaby paints at Baden on Friday.
        mvc.perform(get("/api/agenda/days/" + FRI).header("Authorization", bearer(staff)))
                .andExpect(jsonPath("$.paintingMarketId").isEmpty())
                .andExpect(jsonPath("$.market.id").value(baden.marketId()));
        for (String date : List.of(SAT, SUN)) {
            mvc.perform(get("/api/agenda/days/" + date).header("Authorization", bearer(staff)))
                    .andExpect(jsonPath("$.market.id").value(francis.marketId()));
        }
        // ...so a personalised same-day pickup at Baden on Friday is accepted today (wrong for this weekend).
        mvc.perform(post("/api/agenda/capacity").header("Authorization", bearer(staff)).contentType(MediaType.APPLICATION_JSON)
                        .content(json(Map.of("date", FRI, "durationHours", 1, "handoffMarketDayId", baden.dayIds().get(FRI)))))
                .andExpect(status().isOk()).andExpect(jsonPath("$.ok").value(true));
        // Saturday at Baden is a later day: painted at FRANCIS and carried over, so it is offered.
        mvc.perform(post("/api/agenda/capacity").header("Authorization", bearer(staff)).contentType(MediaType.APPLICATION_JSON)
                        .content(json(Map.of("date", SAT, "durationHours", 1, "handoffMarketDayId", baden.dayIds().get(SAT)))))
                .andExpect(status().isOk()).andExpect(jsonPath("$.ok").value(true));

        // 2. The fix is configuration only: Agenda → "Gaby paints at" = FRANCIS on Fri, Sat and Sun.
        for (String date : List.of(FRI, SAT, SUN)) paintsAt(staff, date, francis.marketId());
        mvc.perform(get("/api/agenda/days/" + FRI).header("Authorization", bearer(staff)))
                .andExpect(jsonPath("$.market.id").value(francis.marketId()));
        // Gaby's painting hours follow FRANCIS (Fri 15–20 → up to 5 paintings).
        mvc.perform(get("/api/painting-days").param("from", FRI).param("to", FRI).header("Authorization", bearer(staff)))
                .andExpect(jsonPath("$[0].openHour").value(15.0)).andExpect(jsonPath("$[0].maxPaintings").value(5));

        // Baden, painted and picked up today (Friday): no automatic slot and no move suggestion.
        mvc.perform(post("/api/agenda/capacity").header("Authorization", bearer(staff)).contentType(MediaType.APPLICATION_JSON)
                        .content(json(Map.of("date", FRI, "durationHours", 1, "handoffMarketDayId", baden.dayIds().get(FRI)))))
                .andExpect(status().isOk()).andExpect(jsonPath("$.ok").value(false))
                .andExpect(jsonPath("$.message").value("Gaby is painting at Weihnachtsquartier – FRANCIS today. Pick another day."));
        mvc.perform(post("/api/agenda/move-suggestion").header("Authorization", bearer(staff)).contentType(MediaType.APPLICATION_JSON)
                        .content(json(Map.of("date", FRI, "handoffDate", FRI, "durationHours", 1,
                                "handoffMarketDayId", baden.dayIds().get(FRI)))))
                .andExpect(status().isNoContent());
        for (String date : List.of(FRI, SAT, SUN)) {
            // Baden, painted and picked up the same later day: offered.
            if (!date.equals(FRI)) {
                mvc.perform(post("/api/agenda/capacity").header("Authorization", bearer(staff)).contentType(MediaType.APPLICATION_JSON)
                                .content(json(Map.of("date", date, "durationHours", 1, "handoffMarketDayId", baden.dayIds().get(date)))))
                        .andExpect(status().isOk()).andExpect(jsonPath("$.ok").value(true));
            }
            // FRANCIS, same day: still offered.
            mvc.perform(post("/api/agenda/capacity").header("Authorization", bearer(staff)).contentType(MediaType.APPLICATION_JSON)
                            .content(json(Map.of("date", date, "durationHours", 1, "handoffMarketDayId", francis.dayIds().get(date)))))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.ok").value(true));
        }

        String badenFri = baden.dayIds().get(FRI);
        // Personalised, sold at Baden, painted and picked up at Baden today → refused.
        mvc.perform(post("/api/orders").header("Authorization", bearer(staff)).contentType(MediaType.APPLICATION_JSON)
                        .content(json(Map.of("soldOnMarketDayId", badenFri,
                                "items", List.of(customItem(false, FRI, 15.0, 16.0, "market", badenFri, 19.0))))))
                .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("PAINT_NOT_AT_THIS_MARKET"));
        // Personalised, sold at Baden on Friday, painted at FRANCIS on Friday, picked up at Baden on Saturday → OK.
        MvcResult later = sell(staff, badenFri, customItem(false, FRI, 15.0, 16.0, "market", baden.dayIds().get(SAT), 14.0));
        org.assertj.core.api.Assertions.assertThat(later.getResponse().getStatus())
                .as(later.getResponse().getContentAsString()).isEqualTo(201);
        // Personalised, sold at Baden on Friday, painted and picked up on Saturday at Baden → OK (carried over).
        MvcResult saturdayAtBaden = sell(staff, badenFri, customItem(false, SAT, 11.0, 12.0, "market", baden.dayIds().get(SAT), 15.0));
        org.assertj.core.api.Assertions.assertThat(saturdayAtBaden.getResponse().getStatus())
                .as(saturdayAtBaden.getResponse().getContentAsString()).isEqualTo(201);
        // Personalised, sold and picked up at FRANCIS the same day → OK.
        MvcResult francisSameDay = sell(staff, francis.dayIds().get(FRI),
                customItem(false, FRI, 16.0, 17.0, "market", francis.dayIds().get(FRI), 19.0));
        org.assertj.core.api.Assertions.assertThat(francisSameDay.getResponse().getStatus())
                .as(francisSameDay.getResponse().getContentAsString()).isEqualTo(201);
        // A ready-made (non-personalised) piece at Baden is not affected.
        var ready = finishedItem();
        ready.put("marketDayId", badenFri);
        MvcResult walkIn = sell(staff, badenFri, ready);
        org.assertj.core.api.Assertions.assertThat(walkIn.getResponse().getStatus())
                .as(walkIn.getResponse().getContentAsString()).isEqualTo(201);

        // Switching Friday back to Baden is never blocked by that booking, and its pickup stays at FRANCIS.
        mvc.perform(patch("/api/painting-days/" + FRI).header("Authorization", bearer(staff))
                        .contentType(MediaType.APPLICATION_JSON).content(json(Map.of("paintingMarketId", baden.marketId()))))
                .andExpect(status().isOk()).andExpect(jsonPath("$.paintingMarketId").value(baden.marketId()));
        mvc.perform(get("/api/orders/" + read(francisSameDay, "$.id") + "/bundle").header("Authorization", bearer(staff)))
                .andExpect(jsonPath("$.items[0].delivery.marketDayId").value(francis.dayIds().get(FRI)))
                .andExpect(jsonPath("$.items[0].delivery.pickupHour").value(19.0));
    }
}
