package com.artwithgab.awg_tracking;

import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.ResultActions;

import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.multipart;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** Owner, 29 Nov 2026: staff keep their own note per ornament, separate from the customer's note, never shown to the customer. */
class StaffNoteApiTests extends ApiTestSupport {
    private static final String SECRET = "Staff only: paint the left ear darker";

    private ResultActions bundle(String token, String orderId) throws Exception {
        return mvc.perform(get("/api/orders/" + orderId + "/bundle").header("Authorization", bearer(token))).andExpect(status().isOk());
    }

    private String firstItem(String token, String orderId) throws Exception {
        return read(bundle(token, orderId).andReturn(), "$.items[0].id");
    }

    private ResultActions setNote(String token, String orderId, String itemId, String note) throws Exception {
        var req = patch("/api/orders/" + orderId + "/items/" + itemId + "/staff-note")
                .contentType(MediaType.APPLICATION_JSON).content(json(java.util.Collections.singletonMap("note", note)));
        if (token != null) req.header("Authorization", bearer(token));
        return mvc.perform(req);
    }

    private String customOrder(String token) throws Exception {
        return saleOk(token, customItem(true, TUE, 10.0, 11.25, "market", dayId(token, SAT), 14.0));
    }

    @Test
    void aSaleKeepsTheTrimmedStaffNoteOfEachOrnament() throws Exception {
        String token = login();
        var custom = customItem(false, TUE, 10.0, 11.0, "market", dayId(token, SAT), 14.0);
        custom.put("staffNote", "  " + SECRET + "  ");
        var finished = finishedItem();
        finished.put("staffNote", "Wrap in tissue");
        String order = saleOk(token, custom, finished);

        bundle(token, order)
                .andExpect(jsonPath("$.items[0].staffNote").value(SECRET))
                .andExpect(jsonPath("$.items[1].staffNote").value("Wrap in tissue"));
    }

    @Test
    void aSaleWithoutStaffNoteShowsAnEmptyNote() throws Exception {
        String token = login();
        String order = customOrder(token);
        bundle(token, order).andExpect(jsonPath("$.items[0].staffNote").value(""));
    }

    @Test
    void aSaleRefusesAStaffNoteLongerThan1000Characters() throws Exception {
        String token = login();
        var custom = customItem(false, TUE, 10.0, 11.0, "market", dayId(token, SAT), 14.0);
        custom.put("staffNote", "x".repeat(1001));
        assertEquals(400, sale(token, custom).getResponse().getStatus());
    }

    @Test
    void patchSetsTrimsAndClearsTheNote() throws Exception {
        String token = login();
        String order = customOrder(token);
        String item = firstItem(token, order);

        setNote(token, order, item, "  " + SECRET + "\n").andExpect(status().isNoContent());
        bundle(token, order).andExpect(jsonPath("$.items[0].staffNote").value(SECRET));

        setNote(token, order, item, "x".repeat(1000)).andExpect(status().isNoContent());
        bundle(token, order).andExpect(jsonPath("$.items[0].staffNote").value("x".repeat(1000)));

        setNote(token, order, item, "   ").andExpect(status().isNoContent());
        bundle(token, order).andExpect(jsonPath("$.items[0].staffNote").value(""));

        setNote(token, order, item, SECRET).andExpect(status().isNoContent());
        setNote(token, order, item, null).andExpect(status().isNoContent());
        bundle(token, order).andExpect(jsonPath("$.items[0].staffNote").value(""));
    }

    @Test
    void patchRefusesANoteLongerThan1000Characters() throws Exception {
        String token = login();
        String order = customOrder(token);
        String item = firstItem(token, order);
        setNote(token, order, item, SECRET).andExpect(status().isNoContent());

        setNote(token, order, item, "x".repeat(1001))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("VALIDATION"))
                .andExpect(jsonPath("$.field").value("note"));
        bundle(token, order).andExpect(jsonPath("$.items[0].staffNote").value(SECRET));
    }

    @Test
    void patchAnswers404ForAnUnknownItemAnd401WithoutAToken() throws Exception {
        String token = login();
        String order = customOrder(token);
        String item = firstItem(token, order);

        setNote(token, order, java.util.UUID.randomUUID().toString(), SECRET).andExpect(status().isNotFound());
        setNote(token, java.util.UUID.randomUUID().toString(), item, SECRET).andExpect(status().isNotFound());
        setNote(null, order, item, SECRET).andExpect(status().isUnauthorized());
        bundle(token, order).andExpect(jsonPath("$.items[0].staffNote").value(""));
    }

    @Test
    void aCancelledOrderRefusesTheNote() throws Exception {
        String token = login();
        String order = customOrder(token);
        String item = firstItem(token, order);
        mvc.perform(post("/api/orders/" + order + "/cancel").header("Authorization", bearer(token)))
                .andExpect(status().isNoContent());

        setNote(token, order, item, SECRET).andExpect(status().isConflict());
        bundle(token, order).andExpect(jsonPath("$.items[0].staffNote").value(""));
    }

    @Test
    void theCustomerNeverSeesTheNoteAndTheirFormKeepsIt() throws Exception {
        String token = login();
        String order = customOrder(token);
        String item = firstItem(token, order);
        setNote(token, order, item, SECRET).andExpect(status().isNoContent());
        MvcResult staffOrder = mvc.perform(get("/api/orders/" + order).header("Authorization", bearer(token))).andReturn();
        String code = read(staffOrder, "$.code");
        String formToken = read(staffOrder, "$.formToken");

        String form = mvc.perform(withIp(get("/api/forms/" + formToken))).andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString();
        assertFalse(form.contains(SECRET), "form view leaks the staff note");
        assertFalse(form.contains("staffNote"), "form view carries a staffNote field");

        String track = mvc.perform(withIp(get("/api/track/" + code))).andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString();
        assertFalse(track.contains(SECRET), "Track leaks the staff note");

        Map<String, Object> payload = Map.of(
                "customerName", "Test Customer", "phone", "+43 660 1234567", "email", "customer@example.com",
                "items", List.of(Map.of("orderItemId", item, "petName", "Bella", "backName", "bella",
                        "note", "Brown and white", "photos", List.of(Map.of("id", "p1", "name", "bella.jpg")))));
        var req = multipart("/api/forms/" + formToken)
                .file(new MockMultipartFile("payload", "payload", "application/json", json(payload).getBytes()))
                .file(new MockMultipartFile("photo-p1", "bella.jpg", "image/jpeg", TestImages.jpeg()));
        String submitted = mvc.perform(withIp(req)).andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        assertFalse(submitted.contains(SECRET), "form submit response leaks the staff note");

        bundle(token, order)
                .andExpect(jsonPath("$.items[0].note").value("Brown and white"))
                .andExpect(jsonPath("$.items[0].staffNote").value(SECRET));
    }
}
