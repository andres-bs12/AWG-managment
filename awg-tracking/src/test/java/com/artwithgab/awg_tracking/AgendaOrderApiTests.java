package com.artwithgab.awg_tracking;

import com.jayway.jsonpath.JsonPath;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.MediaType;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.test.web.servlet.MvcResult;

import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.multipart;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

class AgendaOrderApiTests extends ApiTestSupport {

    @Autowired
    private com.artwithgab.awg_tracking.repository.OrderItemRepository storedItems;

    private static Map<String, Object> inColor(String color, Map<String, Object> item) {
        item.put("color", color);
        return item;
    }

    private void setStatus(String token, String orderId, String status) throws Exception {
        mvc.perform(patch("/api/orders/" + orderId + "/items/" + blockIdOf(token, orderId) + "/status").header("Authorization", bearer(token))
                .contentType(MediaType.APPLICATION_JSON).content(json(Map.of("status", status)))).andExpect(status().isNoContent());
    }

    /**
     * Owner, 5 Dec 2026: one list with everything that still has to be painted. It must not depend on the
     * calendar: a session left on a day that has no market day, or an ornament without a session, is exactly
     * what no Agenda day shows.
     */
    @Test
    void leftToPaintListsEveryUnpaintedOrnamentWhateverItsDay() throws Exception {
        String token = login();
        String sat = dayId(token, SAT);
        String today = saleOk(token, customItem(true, TUE, 10.0, 11.25, "market", sat, 15.0));
        String painting = saleOk(token, customItem(false, WED, 10.0, 11.0, "market", sat, 14.0));
        String forgotten = saleOk(token, customItem(false, TUE, 11.25, 12.25, "market", sat, 14.0));
        // The fixture holds three bases of each colour.
        String noSession = saleOk(token, inColor("green", customItem(false, WED, 11.0, 12.0, "market", sat, 14.0)));
        String painted = saleOk(token, inColor("green", customItem(false, TUE, 12.25, 13.0, "market", sat, 14.0)));
        String handedOver = saleOk(token, inColor("green", customItem(false, "2026-11-26", 10.0, 11.0, "market", sat, 14.0)));
        String cancelled = saleOk(token, inColor("beige", customItem(false, "2026-11-26", 11.0, 12.0, "market", sat, 14.0)));
        saleOk(token, finishedItem());

        setStatus(token, painting, "in_progress");
        setStatus(token, painted, "finished");
        mvc.perform(post("/api/orders/" + cancelled + "/cancel").header("Authorization", bearer(token))).andExpect(status().isNoContent());
        // Monday 23 Nov has no market day in the calendar: no Agenda day lists this session.
        storedItems.findById(UUID.fromString(blockIdOf(token, forgotten))).ifPresent(item -> {
            item.setPaintStart(LocalDateTime.parse("2026-11-23T10:00"));
            item.setPaintEnd(LocalDateTime.parse("2026-11-23T11:00"));
        });
        storedItems.findById(UUID.fromString(blockIdOf(token, handedOver))).ifPresent(item -> item.setHandedOver(true));
        String noSessionItem = JsonPath.read(mvc.perform(get("/api/orders/" + noSession + "/bundle").header("Authorization", bearer(token)))
                .andReturn().getResponse().getContentAsString(), "$.items[0].id");
        storedItems.findById(UUID.fromString(noSessionItem)).ifPresent(item -> {
            item.setPaintStart(null);
            item.setPaintEnd(null);
        });
        storedItems.flush();

        MvcResult res = mvc.perform(get("/api/agenda/left-to-paint").header("Authorization", bearer(token)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.today").value(TUE))
                .andExpect(jsonPath("$.rows.length()").value(4))
                // Without a session first, then the oldest session.
                .andExpect(jsonPath("$.rows[0].orderId").value(noSession))
                .andExpect(jsonPath("$.rows[0].paintDate").doesNotExist())
                .andExpect(jsonPath("$.rows[0].late").value(false))
                .andExpect(jsonPath("$.rows[1].orderId").value(forgotten))
                .andExpect(jsonPath("$.rows[1].paintDate").value("2026-11-23"))
                .andExpect(jsonPath("$.rows[1].startHour").value(10.0))
                .andExpect(jsonPath("$.rows[1].endHour").value(11.0))
                .andExpect(jsonPath("$.rows[1].late").value(true))
                .andExpect(jsonPath("$.rows[1].productionStatus").value("not_started"))
                .andExpect(jsonPath("$.rows[2].orderId").value(today))
                .andExpect(jsonPath("$.rows[2].paintDate").value(TUE))
                .andExpect(jsonPath("$.rows[2].late").value(false))
                .andExpect(jsonPath("$.rows[2].waitingForCustomer").value(true))
                .andExpect(jsonPath("$.rows[2].deliveryKind").value("market"))
                .andExpect(jsonPath("$.rows[2].handoffDate").value(SAT))
                .andExpect(jsonPath("$.rows[2].pickupHour").value(15.0))
                .andExpect(jsonPath("$.rows[2].marketName").isNotEmpty())
                .andExpect(jsonPath("$.rows[2].size").value("big"))
                .andExpect(jsonPath("$.rows[2].color").value("red"))
                .andExpect(jsonPath("$.rows[3].orderId").value(painting))
                .andExpect(jsonPath("$.rows[3].productionStatus").value("in_progress"))
                // Free slots: the paid mark on each ornament.
                .andExpect(jsonPath("$.rows[2].paymentState").value("unpaid"))
                // Free slots: the last parcel that still arrives by Wed 23 Dec leaves on Fri 18 Dec (Tue/Fri
                // collections, 2–3 working days), so Thu 17 Dec is the last day to paint for it.
                .andExpect(jsonPath("$.postCutoff.lastPaintDate").value("2026-12-17"))
                .andExpect(jsonPath("$.postCutoff.collectionDate").value("2026-12-18"))
                .andExpect(jsonPath("$.postCutoff.lastArrival").value("2026-12-23"))
                .andReturn();
        List<String> codes = JsonPath.read(res.getResponse().getContentAsString(), "$.rows[*].orderCode");
        assertEquals(4, codes.stream().filter(code -> code.startsWith("AWG")).count());

        mvc.perform(get("/api/agenda/left-to-paint")).andExpect(status().isUnauthorized());
    }

    private String blockIdOf(String token, String orderId) throws Exception {
        MvcResult res = mvc.perform(get("/api/orders/" + orderId + "/bundle").header("Authorization", bearer(token)))
                .andExpect(status().isOk()).andReturn();
        return read(res, "$.blocks[0].id");
    }

    private void moveBlock(String token, String blockId, String date, double start, int expected) throws Exception {
        mvc.perform(patch("/api/agenda/blocks/" + blockId).header("Authorization", bearer(token))
                        .contentType(MediaType.APPLICATION_JSON).content(json(Map.of("date", date, "startHour", start))))
                .andExpect(status().is(expected));
    }

    @Test
    void capacitySuggestsFirstFreeSlotAfterExistingBlock() throws Exception {
        String token = login();
        Map<String, Object> req = Map.of("date", TUE, "durationHours", 1.0);
        mvc.perform(post("/api/agenda/capacity").header("Authorization", bearer(token))
                        .contentType(MediaType.APPLICATION_JSON).content(json(req)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.ok").value(true))
                .andExpect(jsonPath("$.slot.startHour").value(10.0));

        saleOk(token, customItem(true, TUE, 10.0, 11.25, "market", dayId(token, SAT), 14.0));

        mvc.perform(post("/api/agenda/capacity").header("Authorization", bearer(token))
                        .contentType(MediaType.APPLICATION_JSON).content(json(req)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.ok").value(true))
                .andExpect(jsonPath("$.slot.startHour").value(11.25));
    }

    private org.springframework.test.web.servlet.ResultActions resize(String token, String blockId, String date, double start, double end) throws Exception {
        return mvc.perform(patch("/api/agenda/blocks/" + blockId).header("Authorization", bearer(token))
                .contentType(MediaType.APPLICATION_JSON).content(json(Map.of("date", date, "startHour", start, "endHour", end))));
    }

    /** Gaby, 29 Nov 2026: a session that will take longer must be stretched, also while she paints it. */
    @Test
    void aSessionChangesLengthAndASessionInProgressOnlyItsEnd() throws Exception {
        String token = login();
        String sat = dayId(token, SAT);
        String first = saleOk(token, customItem(false, TUE, 10.0, 11.0, "market", sat, 14.0));
        String second = saleOk(token, customItem(false, TUE, 12.0, 13.0, "market", sat, 14.0));
        String block = blockIdOf(token, first);

        // Longer, shorter, and moved with a new length in one step.
        resize(token, block, TUE, 10.0, 11.5).andExpect(status().isNoContent());
        mvc.perform(get("/api/orders/" + first + "/bundle").header("Authorization", bearer(token)))
                .andExpect(jsonPath("$.blocks[0].startHour").value(10.0)).andExpect(jsonPath("$.blocks[0].endHour").value(11.5));
        resize(token, block, TUE, 10.0, 10.25).andExpect(status().isNoContent());
        resize(token, block, TUE, 10.5, 11.75).andExpect(status().isNoContent());
        mvc.perform(get("/api/orders/" + first + "/bundle").header("Authorization", bearer(token)))
                .andExpect(jsonPath("$.blocks[0].startHour").value(10.5)).andExpect(jsonPath("$.blocks[0].endHour").value(11.75));

        // Under 15 minutes, into the next session, or past the painting hours: refused, nothing changes.
        resize(token, block, TUE, 10.5, 10.6).andExpect(status().isBadRequest()).andExpect(jsonPath("$.field").value("endHour"));
        resize(token, block, TUE, 10.5, 12.5).andExpect(status().isConflict());
        resize(token, blockIdOf(token, second), TUE, 12.0, 13.5).andExpect(status().isBadRequest());
        mvc.perform(get("/api/orders/" + first + "/bundle").header("Authorization", bearer(token)))
                .andExpect(jsonPath("$.blocks[0].endHour").value(11.75));

        // A request without endHour (an older tab) still moves and keeps the length.
        moveBlock(token, block, TUE, 10.0, 204);
        mvc.perform(get("/api/orders/" + first + "/bundle").header("Authorization", bearer(token)))
                .andExpect(jsonPath("$.blocks[0].startHour").value(10.0)).andExpect(jsonPath("$.blocks[0].endHour").value(11.25));

        // While it is being painted the session keeps its start; its end can still change.
        mvc.perform(patch("/api/orders/" + first + "/items/" + block + "/status").header("Authorization", bearer(token))
                .contentType(MediaType.APPLICATION_JSON).content(json(Map.of("status", "in_progress")))).andExpect(status().isNoContent());
        moveBlock(token, block, TUE, 10.25, 409);
        resize(token, block, TUE, 10.25, 11.5).andExpect(status().isConflict());
        resize(token, block, TUE, 10.0, 11.75).andExpect(status().isNoContent());
        mvc.perform(get("/api/orders/" + first + "/bundle").header("Authorization", bearer(token)))
                .andExpect(jsonPath("$.blocks[0].startHour").value(10.0)).andExpect(jsonPath("$.blocks[0].endHour").value(11.75));

        // Painted: nothing moves any more.
        mvc.perform(patch("/api/orders/" + first + "/items/" + block + "/status").header("Authorization", bearer(token))
                .contentType(MediaType.APPLICATION_JSON).content(json(Map.of("status", "finished")))).andExpect(status().isNoContent());
        resize(token, block, TUE, 10.0, 11.0).andExpect(status().isConflict());
    }

    @Test
    void moveBlockSucceedsAndOverlapIs409() throws Exception {
        String token = login();
        String sat = dayId(token, SAT);
        saleOk(token, customItem(true, TUE, 10.0, 11.25, "market", sat, 14.0));
        String orderB = saleOk(token, customItem(true, TUE, 11.5, 12.75, "market", sat, 14.0));
        String blockB = blockIdOf(token, orderB);

        moveBlock(token, blockB, TUE, 10.5, 409); // overlaps the first block
        moveBlock(token, blockB, WED, 10.0, 204); // free on Wednesday, 10:00-11:15

        mvc.perform(get("/api/agenda/days/" + WED).header("Authorization", bearer(token)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.slots[0].block.startHour").value(10.0));
    }

    @Test
    void moveCannotUseAClosedOrFullDayButCanRearrangeTheOnlySlotAtTheLimit() throws Exception {
        String token = login();
        String order = saleOk(token, customItem(false, TUE, 10.0, 11.0, "market", dayId(token, SAT), 14.0));
        String block = blockIdOf(token, order);
        // Closed day refuses moves.
        mvc.perform(patch("/api/painting-days/" + WED).header("Authorization", bearer(token))
                        .contentType(MediaType.APPLICATION_JSON).content(json(Map.of("open", false))))
                .andExpect(status().isOk());
        moveBlock(token, block, WED, 10.0, 409);
        // Open day with <1h window derives max 0 and refuses moves.
        mvc.perform(patch("/api/painting-days/" + WED).header("Authorization", bearer(token))
                        .contentType(MediaType.APPLICATION_JSON).content(json(Map.of("open", true, "openHour", 10.0, "closeHour", 10.75))))
                .andExpect(status().isOk()).andExpect(jsonPath("$.maxPaintings").value(0));
        moveBlock(token, block, WED, 10.0, 409);
        // 1.5h window derives max 1: the existing booking can still be rearranged within it.
        mvc.perform(patch("/api/painting-days/" + TUE).header("Authorization", bearer(token))
                        .contentType(MediaType.APPLICATION_JSON).content(json(Map.of("open", true, "openHour", 10.0, "closeHour", 11.5))))
                .andExpect(status().isOk()).andExpect(jsonPath("$.maxPaintings").value(1));
        moveBlock(token, block, TUE, 10.25, 204);
        mvc.perform(get("/api/agenda/days/" + TUE).header("Authorization", bearer(token)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.slots[0].block.startHour").value(10.25))
                .andExpect(jsonPath("$.slots[0].block.endHour").value(11.25));
    }

    @Test
    void agendaSlotUsesTheFirstPhotoFromTheCustomerForm() throws Exception {
        String token = login();
        String order = saleOk(token, customItem(false, TUE, 10.0, 11.0, "market", dayId(token, SAT), 14.0));
        String itemId = blockIdOf(token, order);
        MvcResult orderResult = mvc.perform(get("/api/orders/" + order).header("Authorization", bearer(token))).andReturn();
        String formToken = read(orderResult, "$.formToken");
        mvc.perform(get("/api/agenda/days/" + TUE).header("Authorization", bearer(token)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.slots[0].photoUrl").doesNotExist());

        var photos = List.of(Map.of("id", "p1", "name", "first.jpg"), Map.of("id", "p2", "name", "second.jpg"));
        var payload = Map.of("customerName", "Maria Muster", "phone", "+43 660 1234567", "email", "maria@example.com",
                "items", List.of(Map.of("orderItemId", itemId, "photos", photos)));
        byte[] jpeg = TestImages.jpeg();
        mvc.perform(withIp(multipart("/api/forms/" + formToken)
                        .file(new MockMultipartFile("payload", "payload", "application/json", json(payload).getBytes()))
                        .file(new MockMultipartFile("photo-p1", "first.jpg", "image/jpeg", jpeg))
                        .file(new MockMultipartFile("photo-p2", "second.jpg", "image/jpeg", jpeg))))
                .andExpect(status().isOk());
        MvcResult agenda = mvc.perform(get("/api/agenda/days/" + TUE).header("Authorization", bearer(token)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.slots[0].item.photos[0].name").value("first.jpg"))
                .andExpect(jsonPath("$.slots[0].item.photos[1].name").value("second.jpg"))
                .andReturn();
        String firstPhotoUrl = read(agenda, "$.slots[0].item.photos[0].dataUrl");
        assertEquals(firstPhotoUrl, this.<String>read(agenda, "$.slots[0].photoUrl"));
    }

    @Test
    void moveSuggestionReturns204WhenNothingToMove() throws Exception {
        String token = login();
        mvc.perform(post("/api/agenda/move-suggestion").header("Authorization", bearer(token))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json(Map.of("date", TUE, "durationHours", 1.0, "handoffDate", SAT))))
                .andExpect(status().isNoContent());
    }

    @Test
    void unfinishingAnItemUndoesHandedOver() throws Exception {
        String token = login();
        String order = saleOk(token, finishedItem());
        String itemId = this.<String>read(mvc.perform(get("/api/orders/" + order + "/bundle")
                .header("Authorization", bearer(token))).andReturn(), "$.items[0].id");

        mvc.perform(patch("/api/orders/" + order + "/handed-over").header("Authorization", bearer(token))
                        .contentType(MediaType.APPLICATION_JSON).content(json(Map.of("handedOver", true))))
                .andExpect(status().isNoContent());
        mvc.perform(get("/api/orders/" + order).header("Authorization", bearer(token)))
                .andExpect(jsonPath("$.handedOver").value(true));

        mvc.perform(patch("/api/orders/" + order + "/items/" + itemId + "/status").header("Authorization", bearer(token))
                        .contentType(MediaType.APPLICATION_JSON).content(json(Map.of("status", "in_progress"))))
                .andExpect(status().isNoContent());
        mvc.perform(get("/api/orders/" + order).header("Authorization", bearer(token)))
                .andExpect(jsonPath("$.handedOver").value(false));
    }

    @Test
    void handoverTracksItemsAndOnlyStartsExpiryAfterTheLastItem() throws Exception {
        String token = login();
        String order = saleOk(token, finishedItem(), finishedItem());
        MvcResult bundle = mvc.perform(get("/api/orders/" + order + "/bundle").header("Authorization", bearer(token))).andReturn();
        String first = read(bundle, "$.items[0].id");
        String second = read(bundle, "$.items[1].id");
        mvc.perform(patch("/api/orders/" + order + "/handed-over").header("Authorization", bearer(token))
                .contentType(MediaType.APPLICATION_JSON).content(json(Map.of("handedOver", true, "itemIds", java.util.List.of(first)))))
                .andExpect(status().isNoContent());
        mvc.perform(get("/api/orders/" + order + "/bundle").header("Authorization", bearer(token)))
                .andExpect(jsonPath("$.order.handedOver").value(false))
                .andExpect(jsonPath("$.items[0].handedOver").value(true))
                .andExpect(jsonPath("$.items[1].handedOver").value(false));
        mvc.perform(patch("/api/orders/" + order + "/handed-over").header("Authorization", bearer(token))
                .contentType(MediaType.APPLICATION_JSON).content(json(Map.of("handedOver", true, "itemIds", java.util.List.of(second)))))
                .andExpect(status().isNoContent());
        mvc.perform(get("/api/orders/" + order + "/bundle").header("Authorization", bearer(token)))
                .andExpect(jsonPath("$.order.handedOver").value(true))
                .andExpect(jsonPath("$.order.handedOverAt").isNotEmpty());
        mvc.perform(patch("/api/orders/" + order + "/handed-over").header("Authorization", bearer(token))
                .contentType(MediaType.APPLICATION_JSON).content(json(Map.of("handedOver", false, "itemIds", java.util.List.of(first)))))
                .andExpect(status().isNoContent());
        mvc.perform(get("/api/orders/" + order + "/bundle").header("Authorization", bearer(token)))
                .andExpect(jsonPath("$.order.handedOver").value(false))
                .andExpect(jsonPath("$.order.handedOverAt").doesNotExist())
                .andExpect(jsonPath("$.items[0].handedOver").value(false))
                .andExpect(jsonPath("$.items[1].handedOver").value(true));
    }

    @Test
    void handedOverBeforeFinishingIs409() throws Exception {
        String token = login();
        String order = saleOk(token, customItem(false, TUE, 10.0, 11.0, "market", dayId(token, SAT), 14.0));
        mvc.perform(patch("/api/orders/" + order + "/handed-over").header("Authorization", bearer(token))
                        .contentType(MediaType.APPLICATION_JSON).content(json(Map.of("handedOver", true))))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.message").value("Finish all ornaments before marking handed over"));
    }

    @Test
    void paymentStateUpdate() throws Exception {
        String token = login();
        String order = saleOk(token, finishedItem());
        mvc.perform(patch("/api/orders/" + order + "/payment-state").header("Authorization", bearer(token))
                        .contentType(MediaType.APPLICATION_JSON).content(json(Map.of("state", "deposit", "method", "cash"))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.paymentState").value("deposit"))
                .andExpect(jsonPath("$.paymentMethod").value("cash"));
        mvc.perform(patch("/api/orders/" + order + "/payment-state").header("Authorization", bearer(token))
                        .contentType(MediaType.APPLICATION_JSON).content(json(Map.of("state", "unpaid"))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.paymentState").value("unpaid"));
        assertEquals(1, 1);
    }
}
