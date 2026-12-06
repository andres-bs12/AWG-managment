package com.artwithgab.awg_tracking;

import com.jayway.jsonpath.JsonPath;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import java.io.ByteArrayOutputStream;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;

/**
 * The customer form sent through the real servlet container. MockMvc builds the multipart request itself, so it
 * never meets Tomcat's own limits (parts per request, bytes per file, header bytes per part): a form that passes
 * every MockMvc test can still be refused in production with "The request could not be read."
 * Runs without a test transaction (the server reads on its own threads) and on its own database.
 */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@Transactional(propagation = Propagation.NOT_SUPPORTED)
@TestPropertySource(properties = {
        "spring.datasource.url=jdbc:h2:mem:awgMultipart;MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE;DEFAULT_NULL_ORDERING=HIGH;DB_CLOSE_DELAY=-1"
})
class MultipartLimitsServerTests extends ApiTestSupport {
    private static final byte[] JPEG = TestImages.jpeg();

    @Value("${local.server.port}")
    private int port;
    @Autowired
    private JdbcTemplate jdbc;

    private record Form(String orderId, String token, String itemId) {
    }

    private record Part(String name, String fileName, String type, byte[] bytes) {
    }

    @BeforeEach
    void refillBases() {
        jdbc.update("update inventory set quantity = 50");
    }

    /** Committed sales are not rolled back: cancel them so the next test finds the calendar free. */
    @AfterEach
    void cancelEverything() {
        jdbc.update("update orders set status = 'CANCELLED'");
    }

    private Form customOrder() throws Exception {
        String staff = login();
        String orderId = saleOk(staff, customItem(true, TUE, 10.0, 11.25, "market", dayId(staff, SAT), 14.0));
        MvcResult order = mvc.perform(get("/api/orders/" + orderId).header("Authorization", bearer(staff))).andReturn();
        MvcResult bundle = mvc.perform(get("/api/orders/" + orderId + "/bundle").header("Authorization", bearer(staff))).andReturn();
        return new Form(orderId, read(order, "$.formToken"), read(bundle, "$.items[0].id"));
    }

    private Part payload(Form form) {
        Map<String, Object> item = new LinkedHashMap<>();
        item.put("orderItemId", form.itemId());
        item.put("petName", "Bella");
        item.put("backName", "bella");
        item.put("note", "");
        item.put("photos", List.of(Map.of("id", "p1", "name", "bella.jpg")));
        Map<String, Object> body = Map.of("customerName", "Maria Muster", "phone", "+43 660 1234567",
                "email", "maria@example.com", "items", List.of(item));
        return new Part("payload", "payload", "application/json", json(body).getBytes(StandardCharsets.UTF_8));
    }

    /** One real HTTP request, exactly as a browser frames a multipart form. */
    private HttpResponse<String> send(Form form, List<Part> parts) throws Exception {
        String boundary = "----awgTestBoundary7MA4YWxkTrZu0gW";
        ByteArrayOutputStream body = new ByteArrayOutputStream();
        for (Part part : parts) {
            body.write(("--" + boundary + "\r\nContent-Disposition: form-data; name=\"" + part.name() + "\"; filename=\""
                    + part.fileName() + "\"\r\nContent-Type: " + part.type() + "\r\n\r\n").getBytes(StandardCharsets.UTF_8));
            body.write(part.bytes());
            body.write("\r\n".getBytes(StandardCharsets.UTF_8));
        }
        body.write(("--" + boundary + "--\r\n").getBytes(StandardCharsets.UTF_8));
        HttpRequest request = HttpRequest.newBuilder(URI.create("http://localhost:" + port + "/api/forms/" + form.token()))
                .header("Content-Type", "multipart/form-data; boundary=" + boundary)
                .POST(HttpRequest.BodyPublishers.ofByteArray(body.toByteArray())).build();
        return HttpClient.newHttpClient().send(request, HttpResponse.BodyHandlers.ofString());
    }

    private void assertStored(Form form) throws Exception {
        mvc.perform(get("/api/orders/" + form.orderId() + "/bundle").header("Authorization", bearer(login())))
                .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath("$.items[0].photos.length()").value(1))
                .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath("$.items[0].formComplete").value(true));
    }

    /** Incident of 2026-12-05: an iPhone screenshot of a photo is a 16-bit PNG far over the old 10 MB limit. */
    @Test
    void aPhoneScreenshotPassesTheContainerAndIsStored() throws Exception {
        Form form = customOrder();
        byte[] screenshot = TestImages.screenshotPng();
        assertTrue(screenshot.length > 17 * 1024 * 1024, "the test image must outweigh a real screenshot: " + screenshot.length);
        HttpResponse<String> res = send(form, List.of(payload(form), new Part("photo-p1", "IMG_7979.PNG", "image/png", screenshot)));
        assertEquals(200, res.statusCode(), res.body());
        assertStored(form);
    }

    /**
     * Tomcat refuses more than 50 parts by default, and its answer is the bare "could not be read". An order of ten
     * ornaments sends 60 photos and the form data; one photo more must reach the application, which names the photos.
     */
    @Test
    void moreThanFiftyPartsReachTheApplication() throws Exception {
        Form form = customOrder();
        List<Part> parts = new ArrayList<>(List.of(payload(form)));
        for (int n = 1; n <= 61; n++) parts.add(new Part("photo-p" + n, "photo" + n + ".jpg", "image/jpeg", JPEG));
        HttpResponse<String> res = send(form, parts);
        assertEquals(400, res.statusCode(), res.body());
        assertEquals("TOO_MANY_PHOTOS", JsonPath.<String>read(res.body(), "$.code"));
        assertEquals("photos", JsonPath.<String>read(res.body(), "$.field"));

        // Sixty photo parts are within the limit: the form is read and the photo it names is stored.
        HttpResponse<String> full = send(form, parts.subList(0, 61));
        assertEquals(200, full.statusCode(), full.body());
        assertStored(form);
    }

    /** A file saved from a chat or a web page can carry a very long name with umlauts: the request stays readable. */
    @Test
    void aVeryLongFileNameDoesNotMakeTheRequestUnreadable() throws Exception {
        Form form = customOrder();
        String name = "Süßes Hündchen im Schnee – Weihnachten bei Oma und Opa ".repeat(12) + ".jpg";
        assertTrue(name.getBytes(StandardCharsets.UTF_8).length > 512, "longer than Tomcat's default header limit of one part");
        HttpResponse<String> res = send(form, List.of(payload(form), new Part("photo-p1", name, "image/jpeg", JPEG)));
        assertEquals(200, res.statusCode(), res.body());
        assertStored(form);
    }

    /** Beyond the photo limit the application answers, at the photos: not the container with a bare 413. */
    @Test
    void aPhotoBeyondTheLimitIsRefusedAtThePhotos() throws Exception {
        Form form = customOrder();
        byte[] beyond = java.util.Arrays.copyOf(JPEG, 32 * 1024 * 1024 + 1);
        HttpResponse<String> res = send(form, List.of(payload(form), new Part("photo-p1", "huge.jpg", "image/jpeg", beyond)));
        assertEquals(400, res.statusCode(), res.body());
        assertEquals("PHOTO_TOO_LARGE", JsonPath.<String>read(res.body(), "$.code"));
        assertEquals("items[0].photos", JsonPath.<String>read(res.body(), "$.field"));
    }
}
