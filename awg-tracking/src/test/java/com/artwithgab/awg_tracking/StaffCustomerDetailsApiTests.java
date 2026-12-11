package com.artwithgab.awg_tracking;

import com.artwithgab.awg_tracking.enums.CheckoutStatus;
import com.artwithgab.awg_tracking.enums.OrderSource;
import com.artwithgab.awg_tracking.model.Order;
import com.artwithgab.awg_tracking.repository.OrderRepository;
import com.artwithgab.awg_tracking.service.OrderNotification;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpMethod;
import org.springframework.http.MediaType;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.test.context.event.ApplicationEvents;
import org.springframework.test.context.event.RecordApplicationEvents;
import org.springframework.test.web.servlet.MvcResult;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.multipart;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@RecordApplicationEvents
class StaffCustomerDetailsApiTests extends ApiTestSupport {

    private static final byte[] JPEG = TestImages.jpeg();

    @Autowired
    private ApplicationEvents events;

    @Autowired
    private OrderRepository orders;

    private record Created(String orderId, String code, String formToken, List<String> itemIds) {
        String itemId() {
            return itemIds.getFirst();
        }
    }

    private Created createOrder(String staff, Map<String, Object>... items) throws Exception {
        String orderId = saleOk(staff, items);
        return inspect(staff, orderId);
    }

    private Created inspect(String staff, String orderId) throws Exception {
        MvcResult order = mvc.perform(get("/api/orders/" + orderId).header("Authorization", bearer(staff))).andReturn();
        MvcResult bundle = mvc.perform(get("/api/orders/" + orderId + "/bundle").header("Authorization", bearer(staff))).andReturn();
        List<String> itemIds = read(bundle, "$.items[*].id");
        return new Created(orderId, read(order, "$.code"), read(order, "$.formToken"), itemIds);
    }

    private MvcResult saveDetails(String staff, String orderId, Map<String, Object> payload, MockMultipartFile... files) throws Exception {
        var req = multipart(HttpMethod.PUT, "/api/orders/" + orderId + "/customer-details")
                .file(new MockMultipartFile("payload", "payload", "application/json", json(payload).getBytes()));
        if (staff != null) req.header("Authorization", bearer(staff));
        for (MockMultipartFile file : files) req.file(file);
        return mvc.perform(withIp(req)).andReturn();
    }

    @Test
    void unauthenticatedRequestsReturn401() throws Exception {
        String staff = login();
        Created c = createOrder(staff, customItem(true, TUE, 10.0, 11.25, "market", dayId(staff, SAT), 14.0));

        MvcResult missingAuth = saveDetails(null, c.orderId(), Map.of("customerName", "Maria Muster"));
        assertEquals(401, missingAuth.getResponse().getStatus());
        assertEquals("UNAUTHORIZED", this.<String>read(missingAuth, "$.code"));

        MvcResult badToken = saveDetails("not-a-valid-session-token", c.orderId(), Map.of("customerName", "Maria Muster"));
        assertEquals(401, badToken.getResponse().getStatus());
    }

    @Test
    void partialSaveUpdatesPresentFieldsAndKeepsAbsentItemsAndContact() throws Exception {
        String staff = login();
        String sat = dayId(staff, SAT);
        Created c = createOrder(staff,
                customItem(true, TUE, 10.0, 11.25, "market", sat, 14.0),
                customItem(false, TUE, 11.25, 12.25, "market", sat, 14.0));

        // First save: phone and first ornament only; name, email and second ornament are omitted.
        Map<String, Object> first = Map.of(
                "phone", "+43 660 1234567",
                "items", List.of(Map.of(
                        "orderItemId", c.itemIds().get(0),
                        "petName", "Bella",
                        "backName", "bella",
                        "note", "Brown ears",
                        "photos", List.of(Map.of("id", "p1", "name", "bella.jpg")))));
        MvcResult r1 = saveDetails(staff, c.orderId(), first,
                new MockMultipartFile("photo-p1", "bella.jpg", "image/jpeg", JPEG));
        assertEquals(200, r1.getResponse().getStatus(), r1.getResponse().getContentAsString());
        assertEquals("", this.<String>read(r1, "$.customer.name"));
        assertEquals("+43 660 1234567", this.<String>read(r1, "$.customer.phone"));
        assertEquals("", this.<String>read(r1, "$.customer.email"));
        assertEquals("Bella", this.<String>read(r1, "$.items[0].petName"));
        assertEquals("BELLA", this.<String>read(r1, "$.items[0].backName"));
        assertEquals("Brown ears", this.<String>read(r1, "$.items[0].note"));
        assertEquals(1, this.<Integer>read(r1, "$.items[0].photos.length()"));
        assertEquals("", this.<String>read(r1, "$.items[1].petName"));
        assertEquals(0, this.<Integer>read(r1, "$.items[1].photos.length()"));
        String firstPhotoUrl = read(r1, "$.items[0].photos[0].dataUrl");

        // Second save: customer name and second ornament only; first ornament and phone stay untouched.
        Map<String, Object> second = Map.of(
                "customerName", "Maria Muster",
                "items", List.of(Map.of(
                        "orderItemId", c.itemIds().get(1),
                        "petName", "Luna",
                        "note", "White paws",
                        "photos", List.of())));
        MvcResult r2 = saveDetails(staff, c.orderId(), second);
        assertEquals(200, r2.getResponse().getStatus(), r2.getResponse().getContentAsString());
        assertEquals("Maria Muster", this.<String>read(r2, "$.customer.name"));
        assertEquals("+43 660 1234567", this.<String>read(r2, "$.customer.phone"));
        assertEquals("Bella", this.<String>read(r2, "$.items[0].petName"));
        assertEquals("BELLA", this.<String>read(r2, "$.items[0].backName"));
        assertEquals(1, this.<Integer>read(r2, "$.items[0].photos.length()"));
        assertEquals("Luna", this.<String>read(r2, "$.items[1].petName"));
        assertEquals("White paws", this.<String>read(r2, "$.items[1].note"));

        // Matches GET /api/forms/{token} and still serves the stored photo.
        mvc.perform(withIp(get("/api/forms/" + c.formToken())))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.customer.name").value("Maria Muster"))
                .andExpect(jsonPath("$.customer.phone").value("+43 660 1234567"))
                .andExpect(jsonPath("$.items[0].backName").value("BELLA"))
                .andExpect(jsonPath("$.items[1].note").value("White paws"));
        mvc.perform(get(firstPhotoUrl))
                .andExpect(status().isOk())
                .andExpect(content().bytes(JPEG));
    }

    @Test
    void blankOrMissingContactAndAddressNeverOverwriteStoredDataOrPlaceholder() throws Exception {
        String staff = login();
        Created c = createOrder(staff, customItem(false, TUE, 10.0, 11.0, "post", dayId(staff, WED), null));

        // Blank name on a fresh stall order leaves the stored "Walk-in" placeholder intact.
        MvcResult initial = saveDetails(staff, c.orderId(), Map.of("customerName", "   ", "phone", "+43 660 1111111"));
        assertEquals(200, initial.getResponse().getStatus());
        assertEquals("", this.<String>read(initial, "$.customer.name"));
        mvc.perform(get("/api/orders/" + c.orderId() + "/bundle").header("Authorization", bearer(staff)))
                .andExpect(jsonPath("$.customer.name").value("Walk-in"));

        // Store full contact and Post address.
        MvcResult populated = saveDetails(staff, c.orderId(), Map.of(
                "customerName", "Maria Muster",
                "phone", "+43 660 1234567",
                "email", "maria@example.com",
                "address", Map.of("line1", "Hauptplatz 1", "postalCode", "4020", "city", "Linz")));
        assertEquals(200, populated.getResponse().getStatus(), populated.getResponse().getContentAsString());

        // Blank strings and missing/blank address keep every stored value.
        MvcResult blank = saveDetails(staff, c.orderId(), Map.of(
                "customerName", "   ",
                "phone", "",
                "email", "   ",
                "address", Map.of("line1", " ", "line2", "", "postalCode", "", "city", "")));
        assertEquals(200, blank.getResponse().getStatus(), blank.getResponse().getContentAsString());
        assertEquals("Maria Muster", this.<String>read(blank, "$.customer.name"));
        assertEquals("+43 660 1234567", this.<String>read(blank, "$.customer.phone"));
        assertEquals("maria@example.com", this.<String>read(blank, "$.customer.email"));
        assertEquals("Linz", this.<String>read(blank, "$.address.city"));
        assertEquals("4020", this.<String>read(blank, "$.address.postalCode"));

        MvcResult emptyPayload = saveDetails(staff, c.orderId(), Map.of());
        assertEquals(200, emptyPayload.getResponse().getStatus());
        assertEquals("Maria Muster", this.<String>read(emptyPayload, "$.customer.name"));
        assertEquals("Linz", this.<String>read(emptyPayload, "$.address.city"));
    }

    @Test
    void emptyPhotoListIsAllowedAndClearsPreviouslyUploadedPhotos() throws Exception {
        String staff = login();
        Created c = createOrder(staff, customItem(true, TUE, 10.0, 11.25, "market", dayId(staff, SAT), 14.0));

        // Saving a custom named ornament with zero photos and no back name yet is allowed for staff.
        MvcResult withoutPhotos = saveDetails(staff, c.orderId(), Map.of(
                "items", List.of(Map.of(
                        "orderItemId", c.itemId(),
                        "petName", "Bella",
                        "backName", "",
                        "note", "Customer will upload photo",
                        "photos", List.of()))));
        assertEquals(200, withoutPhotos.getResponse().getStatus(), withoutPhotos.getResponse().getContentAsString());
        assertEquals(0, this.<Integer>read(withoutPhotos, "$.items[0].photos.length()"));
        assertEquals("Bella", this.<String>read(withoutPhotos, "$.items[0].petName"));
        assertEquals("", this.<String>read(withoutPhotos, "$.items[0].backName"));

        // Upload one photo, then clear it with an empty photo list.
        MvcResult withPhoto = saveDetails(staff, c.orderId(), Map.of(
                        "items", List.of(Map.of(
                                "orderItemId", c.itemId(),
                                "petName", "Bella",
                                "photos", List.of(Map.of("id", "p1", "name", "bella.jpg"))))),
                new MockMultipartFile("photo-p1", "bella.jpg", "image/jpeg", JPEG));
        assertEquals(200, withPhoto.getResponse().getStatus());
        String photoUrl = read(withPhoto, "$.items[0].photos[0].dataUrl");
        mvc.perform(get(photoUrl)).andExpect(status().isOk());

        MvcResult cleared = saveDetails(staff, c.orderId(), Map.of(
                "items", List.of(Map.of("orderItemId", c.itemId(), "petName", "Bella", "photos", List.of()))));
        assertEquals(200, cleared.getResponse().getStatus());
        assertEquals(0, this.<Integer>read(cleared, "$.items[0].photos.length()"));
        mvc.perform(get(photoUrl)).andExpect(status().isNotFound());
    }

    @Test
    void photosAreKeptByIdAlongsideNewUploads() throws Exception {
        String staff = login();
        Created c = createOrder(staff, customItem(false, TUE, 10.0, 11.0, "market", dayId(staff, SAT), 14.0));

        MvcResult first = saveDetails(staff, c.orderId(), Map.of(
                        "items", List.of(Map.of(
                                "orderItemId", c.itemId(),
                                "petName", "Bella",
                                "photos", List.of(Map.of("id", "p1", "name", "first.jpg"))))),
                new MockMultipartFile("photo-p1", "first.jpg", "image/jpeg", JPEG));
        assertEquals(200, first.getResponse().getStatus());
        String keptId = read(first, "$.items[0].photos[0].id");
        String keptUrl = read(first, "$.items[0].photos[0].dataUrl");

        MvcResult second = saveDetails(staff, c.orderId(), Map.of(
                        "items", List.of(Map.of(
                                "orderItemId", c.itemId(),
                                "petName", "Bella",
                                "photos", List.of(
                                        Map.of("id", keptId, "name", "first.jpg"),
                                        Map.of("id", "p2", "name", "second.jpg"))))),
                new MockMultipartFile("photo-p2", "second.jpg", "image/jpeg", JPEG));
        assertEquals(200, second.getResponse().getStatus(), second.getResponse().getContentAsString());
        assertEquals(2, this.<Integer>read(second, "$.items[0].photos.length()"));
        assertEquals(keptId, this.<String>read(second, "$.items[0].photos[0].id"));
        String secondUrl = read(second, "$.items[0].photos[1].dataUrl");

        mvc.perform(get(keptUrl)).andExpect(status().isOk()).andExpect(content().bytes(JPEG));
        mvc.perform(get(secondUrl)).andExpect(status().isOk()).andExpect(content().bytes(JPEG));
    }

    @Test
    void neverSetsFormSubmittedNeverChangesLocaleAndNeverPublishesNotification() throws Exception {
        String staff = login();
        Created c = createOrder(staff, customItem(true, TUE, 10.0, 11.25, "market", dayId(staff, SAT), 14.0));
        events.clear();

        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("customerName", "Maria Muster");
        payload.put("phone", "+43 660 1234567");
        payload.put("email", "maria@example.com");
        payload.put("locale", "en");
        payload.put("items", List.of(Map.of(
                "orderItemId", c.itemId(),
                "petName", "Bella",
                "backName", "bella",
                "note", "Sent on WhatsApp",
                "photos", List.of(Map.of("id", "p1", "name", "bella.jpg")))));

        MvcResult res = saveDetails(staff, c.orderId(), payload,
                new MockMultipartFile("photo-p1", "bella.jpg", "image/jpeg", JPEG));
        assertEquals(200, res.getResponse().getStatus(), res.getResponse().getContentAsString());
        assertFalse(this.<Boolean>read(res, "$.alreadySubmitted"));
        assertFalse(this.<Boolean>read(res, "$.items[0].formComplete"));
        assertEquals(0L, events.stream(OrderNotification.class).count());

        Order stored = orders.findById(UUID.fromString(c.orderId())).orElseThrow();
        assertFalse(stored.isFormSubmitted());
        assertEquals("de", stored.getLocale());

        // When the customer later submits the QR form, it still counts as the first completion.
        String keptPhotoId = read(res, "$.items[0].photos[0].id");
        Map<String, Object> customerSubmit = Map.of(
                "customerName", "Maria Muster",
                "phone", "+43 660 1234567",
                "email", "maria@example.com",
                "locale", "en",
                "items", List.of(Map.of(
                        "orderItemId", c.itemId(),
                        "petName", "Bella",
                        "backName", "BELLA",
                        "note", "Sent on WhatsApp",
                        "photos", List.of(Map.of("id", keptPhotoId, "name", "bella.jpg")))));
        MvcResult submitted = mvc.perform(withIp(multipart("/api/forms/" + c.formToken())
                        .file(new MockMultipartFile("payload", "payload", "application/json", json(customerSubmit).getBytes()))))
                .andReturn();
        assertEquals(200, submitted.getResponse().getStatus(), submitted.getResponse().getContentAsString());
        assertEquals(List.of(OrderNotification.Kind.FORM_COMPLETED),
                events.stream(OrderNotification.class).map(OrderNotification::kind).toList());
        assertEquals("en", orders.findById(UUID.fromString(c.orderId())).orElseThrow().getLocale());
    }

    @Test
    void validatesEmailSizesBackNameAndAddressesWithFieldCodes() throws Exception {
        String staff = login();
        Created namedMarket = createOrder(staff, customItem(true, TUE, 10.0, 11.25, "market", dayId(staff, SAT), 14.0));

        MvcResult badEmail = saveDetails(staff, namedMarket.orderId(), Map.of("email", "not-an-email"));
        assertEquals(400, badEmail.getResponse().getStatus());
        assertEquals("VALIDATION", this.<String>read(badEmail, "$.code"));
        assertEquals("email", this.<String>read(badEmail, "$.field"));

        MvcResult longName = saveDetails(staff, namedMarket.orderId(), Map.of("customerName", "A".repeat(121)));
        assertEquals(400, longName.getResponse().getStatus());
        assertEquals("VALIDATION", this.<String>read(longName, "$.code"));
        assertEquals("customerName", this.<String>read(longName, "$.field"));

        MvcResult longBack = saveDetails(staff, namedMarket.orderId(), Map.of(
                "items", List.of(Map.of("orderItemId", namedMarket.itemId(), "backName", "ßßßßßa", "photos", List.of()))));
        assertEquals(400, longBack.getResponse().getStatus());
        assertEquals("VALIDATION", this.<String>read(longBack, "$.code"));
        assertEquals("items[0].backName", this.<String>read(longBack, "$.field"));

        // Without withName, backName is not required or painted.
        Created unnamedPost = createOrder(staff, customItem(false, WED, 10.0, 11.0, "post", dayId(staff, WED), null));
        MvcResult ignoredBack = saveDetails(staff, unnamedPost.orderId(), Map.of(
                "items", List.of(Map.of("orderItemId", unnamedPost.itemId(), "backName", "LUNA", "photos", List.of()))));
        assertEquals(200, ignoredBack.getResponse().getStatus());
        assertEquals("", this.<String>read(ignoredBack, "$.items[0].backName"));

        // Post address checks Austrian postcode when sent.
        MvcResult badPost = saveDetails(staff, unnamedPost.orderId(), Map.of(
                "address", Map.of("line1", "Hauptplatz 1", "postalCode", "04020", "city", "Linz")));
        assertEquals(400, badPost.getResponse().getStatus());
        assertEquals("POSTAL_INVALID", this.<String>read(badPost, "$.code"));
        assertEquals("address.postalCode", this.<String>read(badPost, "$.field"));

        // Legacy Vienna delivery checks Vienna postcode when sent.
        Created vienna = inspect(staff, legacyViennaOrder(staff, 11.25, false));
        MvcResult outsideVienna = saveDetails(staff, vienna.orderId(), Map.of(
                "address", Map.of("line1", "Hauptplatz 1", "postalCode", "4020", "city", "Linz")));
        assertEquals(400, outsideVienna.getResponse().getStatus());
        assertEquals("POSTAL_OUTSIDE_VIENNA", this.<String>read(outsideVienna, "$.code"));
        assertEquals("address.postalCode", this.<String>read(outsideVienna, "$.field"));

        MvcResult insideVienna = saveDetails(staff, vienna.orderId(), Map.of(
                "address", Map.of("line1", "Neubaugasse 1", "postalCode", "1070", "city", "Wien")));
        assertEquals(200, insideVienna.getResponse().getStatus());
        assertEquals("1070", this.<String>read(insideVienna, "$.address.postalCode"));

        // Invalid image and >60 photo parts share the public form error codes and fields.
        MvcResult badPhoto = saveDetails(staff, namedMarket.orderId(), Map.of(
                        "items", List.of(Map.of(
                                "orderItemId", namedMarket.itemId(),
                                "photos", List.of(Map.of("id", "p1", "name", "bad.jpg"))))),
                new MockMultipartFile("photo-p1", "bad.jpg", "image/jpeg", "<html>not an image</html>".getBytes()));
        assertEquals(400, badPhoto.getResponse().getStatus());
        assertEquals("PHOTO_INVALID", this.<String>read(badPhoto, "$.code"));
        assertEquals("items[0].photos", this.<String>read(badPhoto, "$.field"));

        MockMultipartFile[] tooMany = new MockMultipartFile[61];
        for (int i = 0; i < tooMany.length; i++) {
            tooMany[i] = new MockMultipartFile("photo-p" + i, "p.jpg", "image/jpeg", JPEG);
        }
        MvcResult tooManyRes = saveDetails(staff, namedMarket.orderId(), Map.of(), tooMany);
        assertEquals(400, tooManyRes.getResponse().getStatus());
        assertEquals("TOO_MANY_PHOTOS", this.<String>read(tooManyRes, "$.code"));
        assertEquals("photos", this.<String>read(tooManyRes, "$.field"));
    }

    @Test
    void rejectsUnknownCancelledPendingWebStartedAndHandedOverOrders() throws Exception {
        String staff = login();
        String sat = dayId(staff, SAT);

        // Unknown order -> 404.
        MvcResult unknown = saveDetails(staff, UUID.randomUUID().toString(), Map.of("customerName", "Maria Muster"));
        assertEquals(404, unknown.getResponse().getStatus());

        // Cancelled order -> 404 FORM_CANCELLED.
        Created cancelled = createOrder(staff, customItem(false, TUE, 10.0, 11.0, "market", sat, 14.0));
        mvc.perform(post("/api/orders/" + cancelled.orderId() + "/cancel").header("Authorization", bearer(staff)))
                .andExpect(status().isNoContent());
        MvcResult onCancelled = saveDetails(staff, cancelled.orderId(), Map.of("customerName", "Maria Muster"));
        assertEquals(404, onCancelled.getResponse().getStatus());
        assertEquals("FORM_CANCELLED", this.<String>read(onCancelled, "$.code"));

        // Unconfirmed web checkout (PENDING and REVIEW) -> 409 PAYMENT_PENDING.
        Created webOrder = createOrder(staff, customItem(false, TUE, 10.0, 11.0, "market", sat, 14.0));
        Order entity = orders.findById(UUID.fromString(webOrder.orderId())).orElseThrow();
        entity.setSource(OrderSource.WEB);
        for (CheckoutStatus pendingStatus : List.of(CheckoutStatus.PENDING, CheckoutStatus.REVIEW)) {
            entity.setCheckoutStatus(pendingStatus);
            orders.flush();
            MvcResult pendingRes = saveDetails(staff, webOrder.orderId(), Map.of("customerName", "Maria Muster"));
            assertEquals(409, pendingRes.getResponse().getStatus());
            assertEquals("PAYMENT_PENDING", this.<String>read(pendingRes, "$.code"));
        }

        // Painting started: the contact (and a Post address) can still be corrected, photos can't (409 FORM_LOCKED)
        // and item changes are ignored.
        Created started = createOrder(staff, customItem(false, TUE, 11.0, 12.0, "market", sat, 14.0));
        mvc.perform(patch("/api/orders/" + started.orderId() + "/items/" + started.itemId() + "/status")
                        .header("Authorization", bearer(staff))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json(Map.of("status", "in_progress"))))
                .andExpect(status().isNoContent());
        MvcResult onStarted = saveDetails(staff, started.orderId(), Map.of("customerName", "Maria Muster",
                "items", List.of(Map.of("orderItemId", started.itemId(), "petName", "Bella", "note", "changed", "photos", List.of()))));
        assertEquals(200, onStarted.getResponse().getStatus(), onStarted.getResponse().getContentAsString());
        assertEquals("Maria Muster", orders.findById(UUID.fromString(started.orderId())).orElseThrow().getCustomer().getName());
        assertThat(orders.findById(UUID.fromString(started.orderId())).orElseThrow().getOrderItems().getFirst().getNote()).isNotEqualTo("changed");
        MvcResult photoOnStarted = saveDetails(staff, started.orderId(), Map.of("items", List.of(Map.of("orderItemId", started.itemId(),
                        "petName", "Bella", "photos", List.of(Map.of("id", "p1", "name", "bella.jpg"))))),
                new MockMultipartFile("photo-p1", "bella.jpg", "image/jpeg", JPEG));
        assertEquals(409, photoOnStarted.getResponse().getStatus());
        assertEquals("FORM_LOCKED", this.<String>read(photoOnStarted, "$.code"));

        // Handed over -> 409 FORM_LOCKED.
        Created finishedOnly = createOrder(staff, finishedItem());
        mvc.perform(patch("/api/orders/" + finishedOnly.orderId() + "/handed-over")
                        .header("Authorization", bearer(staff))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json(Map.of("handedOver", true))))
                .andExpect(status().isNoContent());
        MvcResult onHandedOver = saveDetails(staff, finishedOnly.orderId(), Map.of("customerName", "Maria Muster"));
        assertEquals(409, onHandedOver.getResponse().getStatus());
        assertEquals("FORM_LOCKED", this.<String>read(onHandedOver, "$.code"));
    }

    @Test
    void rejectsItemIdsThatDoNotBelongToTheOrder() throws Exception {
        String staff = login();
        String sat = dayId(staff, SAT);
        Created first = createOrder(staff, customItem(false, TUE, 10.0, 11.0, "market", sat, 14.0));
        Created second = createOrder(staff, customItem(false, TUE, 11.0, 12.0, "market", sat, 14.0));

        MvcResult otherOrder = saveDetails(staff, first.orderId(), Map.of(
                "items", List.of(Map.of("orderItemId", second.itemId(), "petName", "Bella", "photos", List.of()))));
        assertEquals(400, otherOrder.getResponse().getStatus());
        assertEquals("VALIDATION", this.<String>read(otherOrder, "$.code"));
        assertEquals("items[0].orderItemId", this.<String>read(otherOrder, "$.field"));

        MvcResult randomId = saveDetails(staff, first.orderId(), Map.of(
                "items", List.of(Map.of("orderItemId", UUID.randomUUID().toString(), "petName", "Bella", "photos", List.of()))));
        assertEquals(400, randomId.getResponse().getStatus());

        MvcResult duplicateId = saveDetails(staff, first.orderId(), Map.of(
                "items", List.of(
                        Map.of("orderItemId", first.itemId(), "petName", "Bella", "photos", List.of()),
                        Map.of("orderItemId", first.itemId(), "petName", "Luna", "photos", List.of()))));
        assertEquals(400, duplicateId.getResponse().getStatus());
        assertEquals("items[1].orderItemId", this.<String>read(duplicateId, "$.field"));
    }

    /** Owner, 2026-12-10: elderly customers without e-mail or phone. Staff tick it instead of typing a made-up address. */
    @Test
    void noEmailAndNoPhoneAreStoredAndATypedValueUnticksThem() throws Exception {
        String staff = login();
        Created c = createOrder(staff, customItem(false, TUE, 10.0, 11.0, "post", dayId(staff, WED), null));
        assertEquals(200, saveDetails(staff, c.orderId(), Map.of("email", "old@example.com", "phone", "+43 660 1234567"))
                .getResponse().getStatus());

        MvcResult none = saveDetails(staff, c.orderId(), Map.of("customerName", "Maria Muster", "noEmail", true, "noPhone", true));
        assertEquals(200, none.getResponse().getStatus(), none.getResponse().getContentAsString());
        assertEquals("", this.<String>read(none, "$.customer.email"));
        assertEquals("", this.<String>read(none, "$.customer.phone"));
        assertEquals(true, this.<Boolean>read(none, "$.customer.noEmail"));
        mvc.perform(get("/api/orders/" + c.orderId() + "/bundle").header("Authorization", bearer(staff)))
                .andExpect(jsonPath("$.customer.noEmail").value(true))
                .andExpect(jsonPath("$.customer.noPhone").value(true));

        // A save without the flags keeps them; a typed value wins over the tick and unticks it.
        assertEquals(true, this.<Boolean>read(saveDetails(staff, c.orderId(), Map.of()), "$.customer.noPhone"));
        MvcResult typed = saveDetails(staff, c.orderId(), Map.of("email", "maria@example.com", "noEmail", true));
        assertEquals("maria@example.com", this.<String>read(typed, "$.customer.email"));
        assertEquals(false, this.<Boolean>read(typed, "$.customer.noEmail"));
        assertEquals(true, this.<Boolean>read(typed, "$.customer.noPhone"));
        MvcResult unticked = saveDetails(staff, c.orderId(), Map.of("noPhone", false));
        assertEquals(false, this.<Boolean>read(unticked, "$.customer.noPhone"));
    }

}
