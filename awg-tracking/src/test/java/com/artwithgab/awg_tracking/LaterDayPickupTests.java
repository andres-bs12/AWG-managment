package com.artwithgab.awg_tracking;

import com.artwithgab.awg_tracking.model.MarketDay;
import com.artwithgab.awg_tracking.model.OrderItem;
import jakarta.persistence.EntityManager;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.MediaType;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.web.servlet.MvcResult;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.LocalTime;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

/**
 * Owner, 2026-11-29: a painting and pickup on the same day at the stall where Gaby is not is refused only
 * when that day is today (nobody can promise "ready in an hour" there). For a later day the ornament is
 * painted where Gaby is and carried to the pickup stall before it opens. Real case: Saturday evening at
 * Kurpark Baden, a sale for Sunday, painted Sunday and picked up Sunday at Baden while Gaby paints at FRANCIS.
 */
@TestPropertySource(properties = {
        "awg.test.clock=2026-11-28T17:00:00Z", // Sat 28 Nov, 18:00 Vienna
        "spring.datasource.url=jdbc:h2:mem:awgLaterDayPickup;MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE;DB_CLOSE_DELAY=-1"
})
class LaterDayPickupTests extends SplitWeekendSupport {
    @Autowired EntityManager em;

    /** The demo stock holds a few bases per colour and finish: every sale here uses its own combination. */
    private Map<String, Object> piece(String color, String finish, String paintDate, double start, double end,
                                             String pickupDay, double pickupHour) {
        Map<String, Object> item = customItem(false, paintDate, start, end, "market", pickupDay, pickupHour);
        item.put("color", color);
        item.put("finish", finish);
        return item;
    }

    private String firstItem(String staff, String orderId) throws Exception {
        return read(mvc.perform(get("/api/orders/" + orderId + "/bundle").header("Authorization", bearer(staff)))
                .andExpect(status().isOk()).andReturn(), "$.items[0].id");
    }

    @Test
    void saturdayEveningSaleAtBadenForSundayIsPaintedAtFrancisButTodayIsStillRefused() throws Exception {
        String staff = login();
        Stall[] stalls = prodWeekend(staff);
        Stall baden = stalls[0];
        Stall francis = stalls[1];
        paintsAt(staff, SAT, francis.marketId());
        paintsAt(staff, SUN, francis.marketId());
        String badenSat = baden.dayIds().get(SAT);
        String badenSun = baden.dayIds().get(SUN);

        // Today at Baden: painting and pickup today are still refused everywhere.
        mvc.perform(post("/api/orders").header("Authorization", bearer(staff)).contentType(MediaType.APPLICATION_JSON)
                        .content(json(Map.of("soldOnMarketDayId", badenSat,
                                "items", List.of(piece("red", "shiny", SAT, 18.0, 19.0, badenSat, 19.5))))))
                .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("PAINT_NOT_AT_THIS_MARKET"))
                .andExpect(jsonPath("$.message").value("Gaby is painting at Weihnachtsquartier – FRANCIS today. Pick another day."));
        mvc.perform(post("/api/agenda/capacity").header("Authorization", bearer(staff)).contentType(MediaType.APPLICATION_JSON)
                        .content(json(Map.of("date", SAT, "durationHours", 1, "handoffMarketDayId", badenSat))))
                .andExpect(status().isOk()).andExpect(jsonPath("$.ok").value(false));
        mvc.perform(post("/api/agenda/make-room").header("Authorization", bearer(staff))
                        .header("Idempotency-Key", "baden-today").contentType(MediaType.APPLICATION_JSON)
                        .content(json(Map.of("date", SAT, "minutes", 60, "marketDayId", badenSat))))
                .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("PAINT_NOT_AT_THIS_MARKET"));

        // Sunday at Baden is a later day: capacity offers a slot.
        mvc.perform(post("/api/agenda/capacity").header("Authorization", bearer(staff)).contentType(MediaType.APPLICATION_JSON)
                        .content(json(Map.of("date", SUN, "durationHours", 1, "handoffMarketDayId", badenSun))))
                .andExpect(status().isOk()).andExpect(jsonPath("$.ok").value(true));

        // The owner's real case: sold at Baden on Saturday, painted Sunday at FRANCIS, picked up Sunday at Baden.
        MvcResult sunday = sell(staff, badenSat, piece("red", "matte", SUN, 11.0, 12.0, badenSun, 14.0));
        assertThat(sunday.getResponse().getStatus()).as(sunday.getResponse().getContentAsString()).isEqualTo(201);
        String sundayOrder = read(sunday, "$.id");
        mvc.perform(get("/api/orders/" + sundayOrder + "/bundle").header("Authorization", bearer(staff)))
                .andExpect(jsonPath("$.items[0].delivery.marketDayId").value(badenSun))
                .andExpect(jsonPath("$.items[0].delivery.pickupHour").value(14.0));
        String sundayItem = firstItem(staff, sundayOrder);

        // A session left over from Friday for a pickup at Baden today cannot be brought onto today.
        MvcResult stale = sell(staff, badenSat, piece("green", "shiny", SUN, 13.0, 14.0, badenSun, 16.0));
        assertThat(stale.getResponse().getStatus()).as(stale.getResponse().getContentAsString()).isEqualTo(201);
        String staleItem = firstItem(staff, read(stale, "$.id"));
        OrderItem leftOver = em.find(OrderItem.class, UUID.fromString(staleItem));
        leftOver.setPaintStart(LocalDateTime.parse(FRI + "T15:00"));
        leftOver.setPaintEnd(LocalDateTime.parse(FRI + "T16:00"));
        leftOver.setHandoffDate(LocalDate.parse(SAT));
        leftOver.setHandoffDay(em.find(MarketDay.class, UUID.fromString(badenSat)));
        leftOver.setPickUpTime(LocalTime.of(19, 30));
        em.flush();
        mvc.perform(patch("/api/agenda/blocks/" + staleItem).header("Authorization", bearer(staff))
                        .contentType(MediaType.APPLICATION_JSON).content(json(Map.of("date", SAT, "startHour", 18.0))))
                .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("PAINT_NOT_AT_THIS_MARKET"));

        // With Sunday full, the move suggestion for a Sunday pickup at Baden carries the booked session to today.
        mvc.perform(patch("/api/painting-days/" + SUN).header("Authorization", bearer(staff))
                        .contentType(MediaType.APPLICATION_JSON).content("{\"openHour\":11,\"closeHour\":12}"))
                .andExpect(status().isOk());
        mvc.perform(post("/api/agenda/move-suggestion").header("Authorization", bearer(staff)).contentType(MediaType.APPLICATION_JSON)
                        .content(json(Map.of("date", SUN, "handoffDate", SUN, "durationHours", 1, "handoffMarketDayId", badenSun))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.blockId").value(sundayItem))
                .andExpect(jsonPath("$.to.date").value(SAT))
                .andExpect(jsonPath("$.freedSlot.date").value(SUN));
    }
}
