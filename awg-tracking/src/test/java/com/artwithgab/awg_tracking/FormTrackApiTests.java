package com.artwithgab.awg_tracking;

import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.test.web.servlet.MvcResult;

import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.multipart;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

class FormTrackApiTests extends ApiTestSupport {

    private static final byte[] JPEG = TestImages.jpeg();

    private record Created(String orderId, String code, String formToken, String itemId) {
    }

    private Created customOrder(String token, String deliveryKind, String dayDate, Double pickup) throws Exception {
        return customOrder(token, deliveryKind, dayDate, pickup, 10.0);
    }

    private Created customOrder(String token, String deliveryKind, String dayDate, Double pickup, double start) throws Exception {
        String orderId = deliveryKind.equals("vienna") ? legacyViennaOrder(token, start, true)
                : saleOk(token, customItem(true, TUE, start, start + 1.25, deliveryKind, dayId(token, dayDate), pickup));
        MvcResult order = mvc.perform(get("/api/orders/" + orderId).header("Authorization", bearer(token))).andReturn();
        MvcResult bundle = mvc.perform(get("/api/orders/" + orderId + "/bundle").header("Authorization", bearer(token))).andReturn();
        return new Created(orderId, read(order, "$.code"), read(order, "$.formToken"), read(bundle, "$.items[0].id"));
    }

    private MvcResult submit(Created c, MockMultipartFile... files) throws Exception {
        return submitNamed(c, "bella", files);
    }

    private MvcResult submitNamed(Created c, String backName, MockMultipartFile... files) throws Exception {
        Map<String, Object> payload = Map.of(
                "customerName", "Maria Muster", "phone", "+43 660 1234567", "email", "maria@example.com",
                "items", List.of(Map.of("orderItemId", c.itemId(), "petName", "Bella", "backName", backName,
                        "note", "Brown and white", "photos", List.of(Map.of("id", "p1", "name", "bella.jpg")))));
        var req = multipart("/api/forms/" + c.formToken())
                .file(new MockMultipartFile("payload", "payload", "application/json", json(payload).getBytes()));
        for (MockMultipartFile f : files) req.file(f);
        return mvc.perform(withIp(req)).andReturn();
    }

    @Test
    void rejectsLetteringThatExpandsBeyondTheLimitOnUppercase() throws Exception {
        Created c = customOrder(login(), "market", SAT, 14.0);
        // ß is painted as SS: five and a half pairs are eleven letters, one over the default limit of 10.
        var res = submitNamed(c, "ßßßßßa", new MockMultipartFile("photo-p1", "bella.jpg", "image/jpeg", JPEG));
        assertEquals(400, res.getResponse().getStatus());
        assertEquals("VALIDATION", this.<String>read(res, "$.code"));
        assertEquals("items[0].backName", this.<String>read(res, "$.field"));
    }

    @Test
    void acceptsTenLettersAfterUppercaseExpansion() throws Exception {
        Created c = customOrder(login(), "market", SAT, 14.0);
        var res = submitNamed(c, "ßßßßß", new MockMultipartFile("photo-p1", "bella.jpg", "image/jpeg", JPEG));
        assertEquals(200, res.getResponse().getStatus());
        mvc.perform(withIp(get("/api/forms/" + c.formToken())))
                .andExpect(jsonPath("$.items[0].backName").value("SSSSSSSSSS"));
    }

    private void setBackNameMax(String token, int max) throws Exception {
        MvcResult prices = mvc.perform(get("/api/prices").header("Authorization", bearer(token))).andReturn();
        Map<String, Object> body = new java.util.HashMap<>();
        body.put("customPrice", read(prices, "$.customPrice"));
        body.put("customMediumPrice", read(prices, "$.customMediumPrice"));
        body.put("finishedPrice", read(prices, "$.finishedPrice"));
        body.put("nameExtra", read(prices, "$.nameExtra"));
        body.put("shippingFee", read(prices, "$.shippingFee"));
        body.put("postCollectionDays", read(prices, "$.postCollectionDays"));
        body.put("backNameMax", max);
        body.put("expectedRevision", ((Number) read(prices, "$.revision")).longValue());
        mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put("/api/prices")
                        .header("Authorization", bearer(token))
                        .contentType(org.springframework.http.MediaType.APPLICATION_JSON).content(json(body)))
                .andExpect(status().isOk());
    }

    @Test
    void aNameSavedUnderAHigherLimitStaysValidWhenResent() throws Exception {
        String staff = login();
        Created c = customOrder(staff, "market", SAT, 14.0);
        setBackNameMax(staff, 6);
        assertEquals(200, submitNamed(c, "Bellaa", new MockMultipartFile("photo-p1", "bella.jpg", "image/jpeg", JPEG))
                .getResponse().getStatus());
        setBackNameMax(staff, 5);
        // The saved six-letter name may be sent again unchanged...
        assertEquals(200, submitNamed(c, "BELLAA", new MockMultipartFile("photo-p1", "bella.jpg", "image/jpeg", JPEG))
                .getResponse().getStatus());
        // ...but a different six-letter name follows the new limit.
        var res = submitNamed(c, "BELLAB", new MockMultipartFile("photo-p1", "bella.jpg", "image/jpeg", JPEG));
        assertEquals(400, res.getResponse().getStatus());
        assertEquals("items[0].backName", this.<String>read(res, "$.field"));
    }

    @Test
    void cancelledOrderFormSaysCancelledOnReadAndSubmit() throws Exception {
        String staff = login();
        Created c = customOrder(staff, "market", SAT, 14.0);
        mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post("/api/orders/" + c.orderId() + "/cancel").header("Authorization", bearer(staff)))
                .andExpect(status().isNoContent());
        // The customer still holds the first QR after the sale was made again: tell them, and save nothing.
        mvc.perform(withIp(get("/api/forms/" + c.formToken())))
                .andExpect(status().isNotFound()).andExpect(jsonPath("$.code").value("FORM_CANCELLED"));
        var res = submit(c, new MockMultipartFile("photo-p1", "bella.jpg", "image/jpeg", JPEG));
        assertEquals(404, res.getResponse().getStatus());
        assertEquals("FORM_CANCELLED", this.<String>read(res, "$.code"));
        mvc.perform(get("/api/orders/" + c.orderId() + "/bundle").header("Authorization", bearer(staff)))
                .andExpect(jsonPath("$.customer.name").value("Walk-in"))
                .andExpect(jsonPath("$.items[0].formComplete").value(false));
    }

    @Test
    void formShowsTheStallDiscountSoTheLinesAddUpToTheTotal() throws Exception {
        String staff = login();
        MvcResult sale = mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post("/api/orders")
                        .header("Authorization", bearer(staff)).contentType(org.springframework.http.MediaType.APPLICATION_JSON)
                        .content(json(Map.of("chargedTotal", 40,
                                "items", List.of(customItem(false, TUE, 10.0, 11.0, "market", dayId(staff, SAT), 14.0))))))
                .andExpect(status().isCreated()).andReturn();
        // Negotiated at the stall before the QR is shown: the customer's first screen already says 40, with the discount.
        mvc.perform(withIp(get("/api/forms/" + this.<String>read(sale, "$.formToken"))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items[0].cost").value(50.0))
                .andExpect(jsonPath("$.discount").value(10.0))
                .andExpect(jsonPath("$.total").value(40.0));
    }

    @Test
    void getFormByToken() throws Exception {
        Created c = customOrder(login(), "market", SAT, 14.0);
        mvc.perform(withIp(get("/api/forms/" + c.formToken())))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.orderCode").value(c.code()))
                .andExpect(jsonPath("$.alreadySubmitted").value(false));
    }

    @Test
    void invalidTokenIs404() throws Exception {
        mvc.perform(withIp(get("/api/forms/this-token-does-not-exist-at-all")))
                .andExpect(status().isNotFound());
    }

    @Test
    void submitStoresJpegAndServesIt() throws Exception {
        String staff = login();
        Created c = customOrder(staff, "market", SAT, 14.0);
        MvcResult res = submit(c, new MockMultipartFile("photo-p1", "bella.jpg", "image/jpeg", JPEG));
        assertEquals(200, res.getResponse().getStatus(), res.getResponse().getContentAsString());

        MvcResult bundle = mvc.perform(get("/api/orders/" + c.orderId() + "/bundle").header("Authorization", bearer(staff)))
                .andExpect(jsonPath("$.items[0].petName").value("Bella"))
                .andExpect(jsonPath("$.items[0].backName").value("BELLA"))
                .andExpect(jsonPath("$.items[0].photos.length()").value(1)).andReturn();
        String url = read(bundle, "$.items[0].photos[0].dataUrl");

        mvc.perform(get(url)) // public: no token
                .andExpect(status().isOk())
                .andExpect(content().contentType(MediaType.IMAGE_JPEG))
                .andExpect(content().bytes(JPEG));
    }

    /**
     * Incident of 2026-12-05: a customer sent an iPhone screenshot of her photo and the form called it too large.
     * A screenshot of a photo is a 16-bit PNG of 12 to 17 MB; when it arrives as the phone wrote it, it is stored.
     */
    @Test
    void aPhoneScreenshotOfAPhotoIsStoredAsItIs() throws Exception {
        String staff = login();
        Created c = customOrder(staff, "market", SAT, 14.0);
        byte[] screenshot = TestImages.screenshotPng();
        assertTrue(screenshot.length > 17 * 1024 * 1024, "the test image must outweigh a real screenshot: " + screenshot.length);
        MvcResult res = submit(c, new MockMultipartFile("photo-p1", "IMG_4821.PNG", "image/png", screenshot));
        assertEquals(200, res.getResponse().getStatus(), res.getResponse().getContentAsString());
        mvc.perform(get("/api/orders/" + c.orderId() + "/bundle").header("Authorization", bearer(staff)))
                .andExpect(jsonPath("$.items[0].photos.length()").value(1))
                .andExpect(jsonPath("$.items[0].formComplete").value(true));
    }

    /** Beyond the limit the answer names the photos, so the form can say what to do right where they are. */
    @Test
    void aPhotoBeyondTheLimitIsRefusedAtThePhotos() throws Exception {
        Created c = customOrder(login(), "market", SAT, 14.0);
        byte[] beyond = java.util.Arrays.copyOf(JPEG, 32 * 1024 * 1024 + 1);
        MvcResult res = submit(c, new MockMultipartFile("photo-p1", "huge.jpg", "image/jpeg", beyond));
        assertEquals(400, res.getResponse().getStatus());
        assertEquals("PHOTO_TOO_LARGE", this.<String>read(res, "$.code"));
        assertEquals("items[0].photos", this.<String>read(res, "$.field"));
    }

    /** With several ornaments the answer names the ornament of the refused photo, not always the first one. */
    @Test
    void aRefusedPhotoIsAnsweredAtItsOwnOrnament() throws Exception {
        String staff = login();
        String sat = dayId(staff, SAT);
        String orderId = saleOk(staff, customItem(false, TUE, 10.0, 11.0, "market", sat, 14.0),
                customItem(false, TUE, 11.0, 12.0, "market", sat, 14.0));
        MvcResult order = mvc.perform(get("/api/orders/" + orderId).header("Authorization", bearer(staff))).andReturn();
        MvcResult bundle = mvc.perform(get("/api/orders/" + orderId + "/bundle").header("Authorization", bearer(staff))).andReturn();
        List<String> items = com.jayway.jsonpath.JsonPath.read(bundle.getResponse().getContentAsString(), "$.items[*].id");
        Map<String, Object> payload = Map.of(
                "customerName", "Maria Muster", "phone", "+43 660 1234567", "email", "maria@example.com",
                "items", List.of(
                        Map.of("orderItemId", items.get(0), "petName", "Bella", "backName", "", "note", "",
                                "photos", List.of(Map.of("id", "p1", "name", "bella.jpg"))),
                        Map.of("orderItemId", items.get(1), "petName", "Luna", "backName", "", "note", "",
                                "photos", List.of(Map.of("id", "p2", "name", "luna.jpg")))));
        MvcResult res = mvc.perform(withIp(multipart("/api/forms/" + this.<String>read(order, "$.formToken"))
                .file(new MockMultipartFile("payload", "payload", "application/json", json(payload).getBytes()))
                .file(new MockMultipartFile("photo-p1", "bella.jpg", "image/jpeg", JPEG))
                .file(new MockMultipartFile("photo-p2", "luna.jpg", "image/jpeg", "<html>not an image</html>".getBytes())))).andReturn();
        assertEquals(400, res.getResponse().getStatus());
        assertEquals("PHOTO_INVALID", this.<String>read(res, "$.code"));
        assertEquals("items[1].photos", this.<String>read(res, "$.field"));
    }

    @Test
    void nonImageFileIs400() throws Exception {
        Created c = customOrder(login(), "market", SAT, 14.0);
        MvcResult res = submit(c, new MockMultipartFile("photo-p1", "evil.jpg", "image/jpeg", "<html>not an image</html>".getBytes()));
        assertEquals(400, res.getResponse().getStatus());
        assertEquals("Photos must be JPEG, PNG, WebP or HEIC images.", this.<String>read(res, "$.message"));
    }

    @Test
    void trackIsPublicByCodeAndUnknownCodeIs404() throws Exception {
        Created c = customOrder(login(), "market", SAT, 14.0);
        mvc.perform(withIp(get("/api/track/" + c.code())))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(c.code()))
                .andExpect(jsonPath("$.status").value("preparing"));
        mvc.perform(withIp(get("/api/track/ZZZ999"))).andExpect(status().isNotFound());
    }

    @Test
    void addressUpdateOnlyForViennaOrdersAndNeedsFormToken() throws Exception {
        String staff = login();
        Map<String, Object> address = Map.of("line1", "Stephansplatz 1", "city", "Wien", "postalCode", "1010");

        Created market = customOrder(staff, "market", SAT, 14.0);
        mvc.perform(withIp(patch("/api/track/" + market.code() + "/address")).header("X-Form-Token", market.formToken())
                        .contentType(MediaType.APPLICATION_JSON).content(json(address)))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.message").value("This order is not delivered in Vienna"));

        Created vienna = customOrder(staff, "vienna", WED, null, 11.5);
        // Without the form token the short public code is not enough.
        mvc.perform(withIp(patch("/api/track/" + vienna.code() + "/address")).contentType(MediaType.APPLICATION_JSON).content(json(address)))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.message").value("Open the link from your order form to change the address."));
        mvc.perform(withIp(patch("/api/track/" + vienna.code() + "/address")).header("X-Form-Token", vienna.formToken())
                        .contentType(MediaType.APPLICATION_JSON).content(json(address)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.delivery.address.city").value("Wien"));
        // The address is only visible on Track with the token.
        mvc.perform(withIp(get("/api/track/" + vienna.code())).header("X-Form-Token", vienna.formToken()))
                .andExpect(jsonPath("$.delivery.address.city").value("Wien"));
        mvc.perform(withIp(get("/api/track/" + vienna.code())))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.delivery.address").doesNotExist());
    }

    @Test
    void truncatedJpegIsRejected() throws Exception {
        Created c = customOrder(login(), "market", SAT, 14.0);
        byte[] cut = TestImages.truncatedJpeg();
        MvcResult res = submit(c, new MockMultipartFile("photo-p1", "bella.jpg", "image/jpeg", cut));
        assertEquals(400, res.getResponse().getStatus());
    }

    private MvcResult submitWithAddress(Created c, Map<String, Object> address) throws Exception {
        Map<String, Object> payload = new java.util.LinkedHashMap<>(Map.of(
                "customerName", "Maria Muster", "phone", "+43 660 1234567", "email", "maria@example.com",
                "items", List.of(Map.of("orderItemId", c.itemId(), "petName", "Bella", "backName", "bella",
                        "photos", List.of(Map.of("id", "p1", "name", "bella.jpg"))))));
        if (address != null) payload.put("address", address);
        var req = multipart("/api/forms/" + c.formToken())
                .file(new MockMultipartFile("payload", "payload", "application/json", json(payload).getBytes()))
                .file(new MockMultipartFile("photo-p1", "bella.jpg", "image/jpeg", JPEG));
        return mvc.perform(withIp(req)).andReturn();
    }

    @Test
    void postFormCollectsAnAustrianAddressAndTrackKeepsItPrivate() throws Exception {
        Created c = customOrder(login(), "post", WED, null);
        mvc.perform(withIp(get("/api/forms/" + c.formToken())))
                .andExpect(jsonPath("$.needsAddress").value(true))
                .andExpect(jsonPath("$.handoffs[0].kind").value("post"))
                .andExpect(jsonPath("$.handoffs[0].arrivalTo").value("2026-12-04"));

        MvcResult none = submitWithAddress(c, null);
        assertEquals(400, none.getResponse().getStatus());
        assertEquals("address", this.<String>read(none, "$.field"));

        MvcResult invalid = submitWithAddress(c, Map.of("line1", "Hauptplatz 1", "postalCode", "04020", "city", "Linz"));
        assertEquals(400, invalid.getResponse().getStatus());
        assertEquals("POSTAL_INVALID", this.<String>read(invalid, "$.code"));
        assertEquals("address.postalCode", this.<String>read(invalid, "$.field"));

        MvcResult saved = submitWithAddress(c, Map.of("line1", "Hauptplatz 1", "postalCode", "4020", "city", "Linz"));
        assertEquals(200, saved.getResponse().getStatus(), saved.getResponse().getContentAsString());
        mvc.perform(withIp(get("/api/forms/" + c.formToken())))
                .andExpect(jsonPath("$.address.city").value("Linz"));
        mvc.perform(withIp(get("/api/track/" + c.code())).header("X-Form-Token", c.formToken()))
                .andExpect(jsonPath("$.delivery.address").doesNotExist())
                .andExpect(jsonPath("$.when.kind").value("post"));
    }

    @Test
    void viennaFormNeedsAnAddressInVienna() throws Exception {
        Created c = customOrder(login(), "vienna", WED, null, 11.5);
        mvc.perform(withIp(get("/api/forms/" + c.formToken())))
                .andExpect(jsonPath("$.needsAddress").value(true))
                .andExpect(jsonPath("$.editable").value(true));

        MvcResult none = submitWithAddress(c, null);
        assertEquals(400, none.getResponse().getStatus());
        assertEquals("address", this.<String>read(none, "$.field"));

        MvcResult linz = submitWithAddress(c, Map.of("line1", "Hauptplatz 1", "postalCode", "4020", "city", "Linz"));
        assertEquals(400, linz.getResponse().getStatus());
        assertEquals("POSTAL_OUTSIDE_VIENNA", this.<String>read(linz, "$.code"));

        MvcResult ok = submitWithAddress(c, Map.of("line1", "Neubaugasse 1", "postalCode", "1070", "city", "Wien"));
        assertEquals(200, ok.getResponse().getStatus(), ok.getResponse().getContentAsString());
        mvc.perform(withIp(get("/api/forms/" + c.formToken())))
                .andExpect(jsonPath("$.address.postalCode").value("1070"));
    }
}
