package com.artwithgab.awg_tracking;

import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.web.servlet.MvcResult;

import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

/**
 * Sunday 29 Nov 2026, as it happened: the day was planned at FRANCIS, then Gaby painted at Kurpark Baden.
 * Switching "Gaby paints at" was impossible because pickups at the other stall blocked it. Owner's rule since
 * that day: a pickup already agreed never depends on where Gaby paints (the ornament is carried to its stall),
 * so the switch always goes through and moves nothing unless it is asked to.
 */
@TestPropertySource(properties = {
        "awg.test.clock=2026-11-29T09:00:00Z", // Sun 29 Nov, 10:00 Vienna
        "spring.datasource.url=jdbc:h2:mem:awgPaintingSwitch;MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE;DB_CLOSE_DELAY=-1"
})
class PaintingMarketSwitchTests extends SplitWeekendSupport {

    /** The demo stock holds a few bases per colour and finish: every sale here uses its own combination. */
    private Map<String, Object> piece(String color, String finish, double start, double end, String pickupDay, double pickupHour) {
        Map<String, Object> item = customItem(false, SUN, start, end, "market", pickupDay, pickupHour);
        item.put("color", color);
        item.put("finish", finish);
        return item;
    }

    private String sellOk(String staff, String soldOn, Map<String, Object> item) throws Exception {
        MvcResult res = sell(staff, soldOn, item);
        assertThat(res.getResponse().getStatus()).as(res.getResponse().getContentAsString()).isEqualTo(201);
        return read(res, "$.id");
    }

    private String firstItem(String staff, String orderId) throws Exception {
        return read(mvc.perform(get("/api/orders/" + orderId + "/bundle").header("Authorization", bearer(staff)))
                .andExpect(status().isOk()).andReturn(), "$.items[0].id");
    }

    private void setStatus(String staff, String orderId, String status) throws Exception {
        mvc.perform(patch("/api/orders/" + orderId + "/items/" + firstItem(staff, orderId) + "/status")
                        .header("Authorization", bearer(staff)).contentType(MediaType.APPLICATION_JSON)
                        .content(json(Map.of("status", status))))
                .andExpect(status().isNoContent());
    }

    private org.springframework.test.web.servlet.ResultActions paintsAt(String staff, String marketId, boolean movePickups) throws Exception {
        Map<String, Object> body = movePickups
                ? Map.of("paintingMarketId", marketId, "movePickups", true)
                : Map.of("paintingMarketId", marketId);
        return mvc.perform(patch("/api/painting-days/" + SUN).header("Authorization", bearer(staff))
                .contentType(MediaType.APPLICATION_JSON).content(json(body)));
    }

    @Test
    void theSwitchNeverDependsOnAgreedPickupsAndMovesThemOnlyWhenAsked() throws Exception {
        String staff = login();
        Stall[] stalls = prodWeekend(staff);
        Stall baden = stalls[0];
        Stall francis = stalls[1];
        String francisSun = francis.dayIds().get(SUN);
        String badenSun = baden.dayIds().get(SUN);
        paintsAt(staff, SUN, francis.marketId());

        // Painted and handed over early (the session still sits on Sunday), and one finished but still at the stall.
        String handedOver = sellOk(staff, francisSun, piece("red", "shiny", 11.0, 12.0, francisSun, 16.0));
        setStatus(staff, handedOver, "finished");
        mvc.perform(patch("/api/orders/" + handedOver + "/handed-over").header("Authorization", bearer(staff))
                        .contentType(MediaType.APPLICATION_JSON).content(json(Map.of("handedOver", true))))
                .andExpect(status().isNoContent());
        String finished = sellOk(staff, francisSun, piece("red", "matte", 12.0, 13.0, francisSun, 15.0));
        setStatus(staff, finished, "finished");

        // With only painted ornaments left at FRANCIS, Gaby can move to Baden and back.
        paintsAt(staff, baden.marketId(), false).andExpect(status().isOk())
                .andExpect(jsonPath("$.paintingMarketId").value(baden.marketId()));
        paintsAt(staff, francis.marketId(), false).andExpect(status().isOk());

        // Two ornaments still to paint, both promised at FRANCIS today; the early one before Baden opens (12:30).
        String early = sellOk(staff, francisSun, piece("green", "shiny", 11.0, 12.0, francisSun, 12.25));
        String late = sellOk(staff, francisSun, piece("green", "matte", 13.25, 14.25, francisSun, 17.0));

        // Gaby moves to Baden: the switch goes through and both pickups stay at FRANCIS, as the customers were told.
        paintsAt(staff, baden.marketId(), false).andExpect(status().isOk())
                .andExpect(jsonPath("$.paintingMarketId").value(baden.marketId()));
        mvc.perform(get("/api/orders/" + early + "/bundle").header("Authorization", bearer(staff)))
                .andExpect(jsonPath("$.items[0].delivery.marketDayId").value(francisSun))
                .andExpect(jsonPath("$.items[0].delivery.pickupHour").value(12.25));
        mvc.perform(get("/api/orders/" + late + "/bundle").header("Authorization", bearer(staff)))
                .andExpect(jsonPath("$.items[0].delivery.marketDayId").value(francisSun))
                .andExpect(jsonPath("$.items[0].delivery.pickupHour").value(17.0));
        // Their sessions can still be rearranged within the day, wherever she paints.
        mvc.perform(patch("/api/agenda/blocks/" + firstItem(staff, late)).header("Authorization", bearer(staff))
                        .contentType(MediaType.APPLICATION_JSON).content(json(Map.of("date", SUN, "startHour", 14.0))))
                .andExpect(status().isNoContent());
        // A new same-day promise at FRANCIS is still refused while she paints at Baden.
        mvc.perform(post("/api/orders").header("Authorization", bearer(staff)).contentType(MediaType.APPLICATION_JSON)
                        .content(json(Map.of("soldOnMarketDayId", francisSun,
                                "items", List.of(piece("beige", "matte", 16.0, 17.0, francisSun, 17.5))))))
                .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("PAINT_NOT_AT_THIS_MARKET"));

        // Only an explicit request moves the open pickups along with her.
        paintsAt(staff, francis.marketId(), false).andExpect(status().isOk());
        paintsAt(staff, baden.marketId(), true).andExpect(status().isOk())
                .andExpect(jsonPath("$.paintingMarketId").value(baden.marketId()));

        // Asked to, the open pickups follow Gaby; the early one moves to Baden's opening hour, the late one keeps its hour.
        mvc.perform(get("/api/orders/" + early + "/bundle").header("Authorization", bearer(staff)))
                .andExpect(jsonPath("$.items[0].delivery.marketId").value(baden.marketId()))
                .andExpect(jsonPath("$.items[0].delivery.marketDayId").value(badenSun))
                .andExpect(jsonPath("$.items[0].delivery.pickupHour").value(12.5));
        mvc.perform(get("/api/orders/" + late + "/bundle").header("Authorization", bearer(staff)))
                .andExpect(jsonPath("$.items[0].delivery.marketDayId").value(badenSun))
                .andExpect(jsonPath("$.items[0].delivery.pickupHour").value(17.0));
        // Painted ornaments stay where the customer was told to collect them.
        mvc.perform(get("/api/orders/" + finished + "/bundle").header("Authorization", bearer(staff)))
                .andExpect(jsonPath("$.items[0].delivery.marketDayId").value(francisSun));
        mvc.perform(get("/api/orders/" + handedOver + "/bundle").header("Authorization", bearer(staff)))
                .andExpect(jsonPath("$.items[0].delivery.marketDayId").value(francisSun));

        // Baden now takes a same-day ornament; FRANCIS no longer does.
        String evening = sellOk(staff, badenSun, piece("beige", "shiny", 15.0, 16.0, badenSun, 19.0));
        mvc.perform(post("/api/orders").header("Authorization", bearer(staff)).contentType(MediaType.APPLICATION_JSON)
                        .content(json(Map.of("soldOnMarketDayId", francisSun,
                                "items", List.of(piece("beige", "matte", 16.0, 17.0, francisSun, 17.5))))))
                .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("PAINT_NOT_AT_THIS_MARKET"));

        // Going back to FRANCIS (closes 18:00) cannot carry a 19:00 pickup: nothing changes.
        paintsAt(staff, francis.marketId(), true).andExpect(status().isConflict())
                .andExpect(jsonPath("$.message").value(org.hamcrest.Matchers.containsString("A pickup at 19:00 is after")));
        mvc.perform(get("/api/agenda/days/" + SUN).header("Authorization", bearer(staff)))
                .andExpect(jsonPath("$.paintingMarketId").value(baden.marketId()));
        mvc.perform(get("/api/orders/" + evening + "/bundle").header("Authorization", bearer(staff)))
                .andExpect(jsonPath("$.items[0].delivery.marketDayId").value(badenSun));
        mvc.perform(get("/api/orders/" + late + "/bundle").header("Authorization", bearer(staff)))
                .andExpect(jsonPath("$.items[0].delivery.marketDayId").value(badenSun));
    }
}
