package com.artwithgab.awg_tracking;

import com.artwithgab.awg_tracking.enums.OnlinePaymentStatus;
import com.artwithgab.awg_tracking.model.OnlinePayment;
import com.artwithgab.awg_tracking.payment.StripeClient;
import com.artwithgab.awg_tracking.repository.OnlinePaymentRepository;
import com.artwithgab.awg_tracking.repository.OrderRepository;
import com.artwithgab.awg_tracking.service.OnlinePaymentService;
import com.artwithgab.awg_tracking.service.OrderNotification;
import com.artwithgab.awg_tracking.service.OrderService;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MvcResult;

import java.math.BigDecimal;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Duration;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.function.BiFunction;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.atLeastOnce;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** Send link (owner, 2026-12-10): a remote customer pays a stall sale online; the order waits for it. Stripe mocked. */
@org.springframework.test.context.event.RecordApplicationEvents
@TestPropertySource(properties = {
        "spring.datasource.url=jdbc:h2:mem:awgSendLink;MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE;DEFAULT_NULL_ORDERING=HIGH;DB_CLOSE_DELAY=-1"
})
class SendLinkApiTests extends ApiTestSupport {
    private static final Map<String, String> LINZ = Map.of("line1", "Hauptplatz 1", "postalCode", "4020", "city", "Linz");

    @MockitoBean StripeClient stripe;
    @Autowired OrderRepository orders;
    @Autowired OnlinePaymentRepository payments;
    @Autowired OnlinePaymentService onlinePayments;
    @Autowired OrderService orderService;
    @Autowired JdbcTemplate jdbc;
    @Autowired Clock clock;
    @Autowired org.springframework.test.context.event.ApplicationEvents events;

    private final List<String> created = new ArrayList<>();

    @BeforeEach
    void stripeOk() {
        when(stripe.isConfigured()).thenReturn(true);
        when(stripe.createPaymentSession(anyString(), anyString(), anyString(), any(), anyString(), any(), any(), any()))
                .thenAnswer(a -> {
                    String id = a.getArgument(0, String.class).replace("-", "");
                    return new StripeClient.Session("cs_test_" + id, "https://checkout.stripe.test/" + id);
                });
        when(stripe.verifySignature(anyString(), anyString())).thenReturn(true);
        when(stripe.expireOrReconcile(anyString())).thenReturn("expired");
        when(stripe.retrieveSession(anyString())).thenReturn(session("open", "unpaid"));
    }

    private static tools.jackson.databind.JsonNode session(String status, String paymentStatus) {
        return new tools.jackson.databind.ObjectMapper().createObjectNode().put("status", status).put("payment_status", paymentStatus)
                .put("amount_total", 5000).put("currency", "eur");
    }

    /** Frees the painting time again: the home calendar has only a few sessions a day. */
    @AfterEach
    void cancelCreated() {
        for (String id : created) {
            try {
                orderService.cancelOrder(UUID.fromString(id));
            } catch (RuntimeException ignored) {
                // A handed-over order stays; it holds no painting time.
            }
        }
        created.clear();
    }

    // ─── Helpers ────────────────────────────────────────────────────────────

    private String customSale(String token) throws Exception {
        String sat = dayId(token, SAT);
        return firstFreeSlot(token, (date, start) -> customItem(false, date, start, start + 1, "market", sat, 14.0));
    }

    private String postSale(String token) throws Exception {
        return firstFreeSlot(token, (date, start) -> {
            var item = customItem(false, date, start, start + 1, "post", null, null);
            item.put("address", LINZ);
            return item;
        });
    }

    private String firstFreeSlot(String token, BiFunction<String, Double, Map<String, Object>> item) throws Exception {
        for (String date : List.of(TUE, WED)) {
            for (double start : new double[]{10, 11, 12}) {
                MvcResult res = sale(token, item.apply(date, start));
                if (res.getResponse().getStatus() == 201) {
                    String id = read(res, "$.id");
                    created.add(id);
                    return id;
                }
            }
        }
        throw new AssertionError("No free painting time left for the test sale");
    }

    /** Like firstFreeSlot, with a whole sale body (customer fields, several items). */
    private String firstFreeSale(String token, BiFunction<String, Double, Map<String, Object>> body) throws Exception {
        for (String date : List.of(TUE, WED)) {
            for (double start : new double[]{10, 11, 12}) {
                MvcResult res = mvc.perform(post("/api/orders").header("Authorization", bearer(token))
                        .contentType(MediaType.APPLICATION_JSON).content(json(body.apply(date, start)))).andReturn();
                if (res.getResponse().getStatus() == 201) {
                    String id = read(res, "$.id");
                    created.add(id);
                    return id;
                }
            }
        }
        throw new AssertionError("No free painting time left for the test sale");
    }

    private MvcResult request(String token, String orderId, String mode, Double deposit) throws Exception {
        Map<String, Object> body = new HashMap<>();
        body.put("mode", mode);
        if (deposit != null) body.put("deposit", deposit);
        return mvc.perform(put("/api/orders/" + orderId + "/online-payment").header("Authorization", bearer(token))
                .contentType(MediaType.APPLICATION_JSON).content(json(body))).andReturn();
    }

    private void requestOk(String token, String orderId, String mode, Double deposit) throws Exception {
        MvcResult res = request(token, orderId, mode, deposit);
        assertThat(res.getResponse().getStatus()).as(res.getResponse().getContentAsString()).isEqualTo(200);
    }

    private String formToken(String token, String orderId) throws Exception {
        return read(mvc.perform(get("/api/orders/" + orderId).header("Authorization", bearer(token))).andReturn(), "$.formToken");
    }

    private String itemId(String orderId) {
        return orders.findById(UUID.fromString(orderId)).orElseThrow().getOrderItems().getFirst().getId().toString();
    }

    private MvcResult start(String formToken) throws Exception {
        return mvc.perform(withIp(post("/api/pay/" + formToken)).contentType(MediaType.APPLICATION_JSON).content("{\"locale\":\"en\"}")).andReturn();
    }

    private String startOk(String formToken) throws Exception {
        MvcResult res = start(formToken);
        assertThat(res.getResponse().getStatus()).as(res.getResponse().getContentAsString()).isEqualTo(200);
        return read(res, "$.checkoutUrl");
    }

    private void setSource(String orderId, com.artwithgab.awg_tracking.enums.OrderSource source) {
        var stored = orders.findById(UUID.fromString(orderId)).orElseThrow();
        stored.setSource(source);
        orders.saveAndFlush(stored);
    }

    private OnlinePayment openSession(String orderId) {
        List<OnlinePayment> open = payments.findByOrderIdAndStatus(UUID.fromString(orderId), OnlinePaymentStatus.OPEN);
        assertThat(open).hasSize(1);
        return open.getFirst();
    }

    private void webhook(String type, String sessionId, String paymentStatus, long cents) throws Exception {
        webhook(type, sessionId, paymentStatus, cents, Map.of());
    }

    private void webhook(String type, String sessionId, String paymentStatus, long cents, Map<String, Object> extra) throws Exception {
        Map<String, Object> object = new HashMap<>(Map.of("id", sessionId, "payment_status", paymentStatus,
                "amount_total", cents, "currency", "eur", "metadata", Map.of("purpose", "send_link")));
        object.putAll(extra);
        String event = json(Map.of("type", type, "data", Map.of("object", object)));
        mvc.perform(post("/api/shop/stripe/webhook").header("Stripe-Signature", "t=1,v1=00")
                .contentType(MediaType.APPLICATION_JSON).content(event)).andExpect(status().isOk());
    }

    private MvcResult staff(String token, org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder req, Object body) throws Exception {
        return mvc.perform(req.header("Authorization", bearer(token)).contentType(MediaType.APPLICATION_JSON).content(json(body))).andReturn();
    }

    private void assertCode(MvcResult res, int status, String code) throws Exception {
        assertThat(res.getResponse().getStatus()).as(res.getResponse().getContentAsString()).isEqualTo(status);
        assertThat(this.<String>read(res, "$.code")).isEqualTo(code);
    }

    /** Painting is held while the payment is open; tests that need a finished item set it directly. */
    private void finishItem(String orderId) {
        var stored = orders.findById(UUID.fromString(orderId)).orElseThrow();
        stored.getOrderItems().getFirst().setProductionStatus(com.artwithgab.awg_tracking.enums.ProductionStatus.FINISHED);
        orders.saveAndFlush(stored);
    }

    private List<OrderNotification> notifications(String orderId, OrderNotification.Kind kind) {
        return events.stream(OrderNotification.class).filter(e -> orderId.equals(e.orderId()) && e.kind() == kind).toList();
    }

    private MvcResult setStatus(String token, String orderId, String status) throws Exception {
        return mvc.perform(patch("/api/orders/" + orderId + "/items/" + itemId(orderId) + "/status").header("Authorization", bearer(token))
                .contentType(MediaType.APPLICATION_JSON).content(json(Map.of("status", status)))).andReturn();
    }

    private org.springframework.test.web.servlet.ResultActions order(String token, String orderId) throws Exception {
        return mvc.perform(get("/api/orders/" + orderId).header("Authorization", bearer(token))).andExpect(status().isOk());
    }

    // ─── Rules ──────────────────────────────────────────────────────────────

    @Test
    void fullPaymentPaysTheBalanceAndOnlyThenPaintingStarts() throws Exception {
        String token = login();
        String id = customSale(token);
        requestOk(token, id, "full", null);
        order(token, id).andExpect(jsonPath("$.onlinePayment.mode").value("full"))
                .andExpect(jsonPath("$.onlinePayment.amountDue").value(50.0))
                .andExpect(jsonPath("$.onlinePayment.overdue").value(false));

        // "Solo cuando se paga se puede continuar."
        MvcResult blocked = setStatus(token, id, "in_progress");
        assertThat(blocked.getResponse().getStatus()).isEqualTo(409);
        assertThat(this.<String>read(blocked, "$.code")).isEqualTo("ONLINE_PAYMENT_PENDING");

        String form = formToken(token, id);
        mvc.perform(get("/api/pay/" + form)).andExpect(status().isOk())
                .andExpect(jsonPath("$.state").value("due"))
                .andExpect(jsonPath("$.amountDue").value(50.0))
                .andExpect(jsonPath("$.balanceAfter").value(0.0));

        String url = startOk(form);
        assertThat(startOk(form)).as("a second tap gets the same Stripe page").isEqualTo(url);
        verify(stripe, times(1)).createPaymentSession(anyString(), eq(id), anyString(), any(), anyString(),
                eq(new BigDecimal("50.00")), any(), eq("en"));

        String session = openSession(id).getStripeSessionId();
        webhook("checkout.session.completed", session, "paid", 5000);
        webhook("checkout.session.completed", session, "paid", 5000);
        order(token, id).andExpect(jsonPath("$.paymentState").value("paid"))
                .andExpect(jsonPath("$.amountPaid").value(50.0))
                .andExpect(jsonPath("$.paymentMethod").value("card"))
                .andExpect(jsonPath("$.onlinePayment").doesNotExist())
                .andExpect(jsonPath("$.onlinePaymentReview").value(false));
        assertThat(setStatus(token, id, "in_progress").getResponse().getStatus()).isEqualTo(204);

        mvc.perform(get("/api/pay/" + form)).andExpect(jsonPath("$.state").value("settled"));
        MvcResult again = start(form);
        assertThat(again.getResponse().getStatus()).isEqualTo(409);
        assertThat(this.<String>read(again, "$.code")).isEqualTo("ONLINE_PAYMENT_DONE");
    }

    @Test
    void depositDefaultsToHalfMustStayBelowTheTotalAndIsRecordedAsADeposit() throws Exception {
        String token = login();
        String id = customSale(token);
        assertThat(request(token, id, "deposit", 50.0).getResponse().getStatus()).isEqualTo(400);
        assertThat(request(token, id, "deposit", 0.0).getResponse().getStatus()).isEqualTo(400);
        requestOk(token, id, "deposit", null);
        order(token, id).andExpect(jsonPath("$.onlinePayment.deposit").value(25.0))
                .andExpect(jsonPath("$.onlinePayment.amountDue").value(25.0));
        requestOk(token, id, "deposit", 20.0);
        String form = formToken(token, id);
        mvc.perform(get("/api/pay/" + form)).andExpect(jsonPath("$.amountDue").value(20.0))
                .andExpect(jsonPath("$.balanceAfter").value(30.0));

        startOk(form);
        webhook("checkout.session.completed", openSession(id).getStripeSessionId(), "paid", 2000);
        order(token, id).andExpect(jsonPath("$.paymentState").value("deposit"))
                .andExpect(jsonPath("$.amountPaid").value(20.0))
                .andExpect(jsonPath("$.onlinePayment").doesNotExist());

        MvcResult second = request(token, id, "deposit", 10.0);
        assertThat(second.getResponse().getStatus()).isEqualTo(400);
        assertThat(this.<String>read(second, "$.code")).isEqualTo("ONLINE_DEPOSIT_PAID");
        requestOk(token, id, "full", null);
        order(token, id).andExpect(jsonPath("$.onlinePayment.amountDue").value(30.0));
    }

    /** Owner, 2026-12-11: Post orders may pay a deposit online too; a second link with Full asks for the rest. */
    @Test
    void ordersSentByPostCanPayADepositAndThenTheRest() throws Exception {
        String token = login();
        String id = postSale(token);
        requestOk(token, id, "deposit", 20.0);
        startOk(formToken(token, id));
        String first = openSession(id).getStripeSessionId();
        webhook("checkout.session.completed", first, "paid", 2000, Map.of());
        order(token, id).andExpect(jsonPath("$.paymentState").value("deposit")).andExpect(jsonPath("$.amountPaid").value(20.0));

        requestOk(token, id, "full", null);
        double rest = this.<Number>read(order(token, id).andReturn(), "$.onlinePayment.amountDue").doubleValue();
        startOk(formToken(token, id));
        webhook("checkout.session.completed", openSession(id).getStripeSessionId(), "paid", Math.round(rest * 100), Map.of());
        order(token, id).andExpect(jsonPath("$.paymentState").value("paid"));
    }

    @Test
    void anUnexpectedAmountIsKeptForReviewInsteadOfBeingRecorded() throws Exception {
        String token = login();
        String id = customSale(token);
        requestOk(token, id, "full", null);
        startOk(formToken(token, id));
        webhook("checkout.session.completed", openSession(id).getStripeSessionId(), "paid", 100);

        order(token, id).andExpect(jsonPath("$.paymentState").value("unpaid"))
                .andExpect(jsonPath("$.onlinePaymentReview").value(true))
                .andExpect(jsonPath("$.needsReview").value(true));
        String code = orders.findById(UUID.fromString(id)).orElseThrow().getCode();
        mvc.perform(get("/api/orders/attention").header("Authorization", bearer(token)))
                .andExpect(jsonPath("$[?(@.code=='" + code + "')].onlinePaymentReview").value(true));
        mvc.perform(post("/api/orders/" + id + "/reviewed").header("Authorization", bearer(token))).andExpect(status().isOk());
        order(token, id).andExpect(jsonPath("$.onlinePaymentReview").value(false));
    }

    /** Owner, 2026-12-11: with a link open, cash is never recorded from the payment panel, only collected at handover. */
    @Test
    void withALinkOpenCashIsOnlyTakenAtHandoverAndALatePaymentGoesToReview() throws Exception {
        String token = login();
        String id = customSale(token);
        requestOk(token, id, "full", null);
        startOk(formToken(token, id));
        String session = openSession(id).getStripeSessionId();

        org.mockito.Mockito.clearInvocations(stripe);
        assertCode(staff(token, patch("/api/orders/" + id + "/payment-state"), Map.of("state", "paid", "method", "cash")), 409, "ONLINE_PAYMENT_OPEN");
        assertCode(staff(token, patch("/api/orders/" + id + "/payment-state"), Map.of("state", "deposit", "method", "card", "amountPaid", 20)), 409, "ONLINE_PAYMENT_OPEN");
        verify(stripe, org.mockito.Mockito.never()).expireOrReconcile(anyString());
        order(token, id).andExpect(jsonPath("$.paymentState").value("unpaid")).andExpect(jsonPath("$.onlinePayment.mode").value("full"));

        // Handing over, the customer pays cash instead: collected there, and the request ends.
        finishItem(id);
        staff(token, patch("/api/orders/" + id + "/handed-over"), Map.of("handedOver", true, "collectMethod", "cash"));
        verify(stripe, atLeastOnce()).expireOrReconcile(session);
        assertThat(payments.findByStripeSessionId(session).orElseThrow().getStatus()).isEqualTo(OnlinePaymentStatus.EXPIRED);
        order(token, id).andExpect(jsonPath("$.paymentState").value("paid")).andExpect(jsonPath("$.onlinePayment").doesNotExist());

        // The customer paid on the Stripe page in the same minute: paid twice, staff refunds one.
        webhook("checkout.session.completed", session, "paid", 5000);
        assertThat(payments.findByStripeSessionId(session).orElseThrow().getStatus()).isEqualTo(OnlinePaymentStatus.REVIEW);
        order(token, id).andExpect(jsonPath("$.paymentMethod").value("cash"))
                .andExpect(jsonPath("$.onlinePaymentReview").value(true));
    }

    /** To take money before handover, staff stop the online payment first: one deliberate step, then the panel works. */
    @Test
    void stoppingTheLinkFirstLetsStaffRecordAPaymentBeforeHandover() throws Exception {
        String token = login();
        String id = customSale(token);
        requestOk(token, id, "deposit", null);
        staff(token, delete("/api/orders/" + id + "/online-payment"), Map.of());
        MvcResult paid = staff(token, patch("/api/orders/" + id + "/payment-state"), Map.of("state", "deposit", "method", "cash", "amountPaid", 20));
        assertThat(paid.getResponse().getStatus()).as(paid.getResponse().getContentAsString()).isEqualTo(200);
        order(token, id).andExpect(jsonPath("$.paymentState").value("deposit")).andExpect(jsonPath("$.onlinePayment").doesNotExist());
    }

    @Test
    void stoppingTheOnlinePaymentReleasesTheHold() throws Exception {
        String token = login();
        String id = customSale(token);
        requestOk(token, id, "full", null);
        mvc.perform(delete("/api/orders/" + id + "/online-payment").header("Authorization", bearer(token)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.onlinePayment").doesNotExist());
        assertThat(setStatus(token, id, "in_progress").getResponse().getStatus()).isEqualTo(204);
        MvcResult pay = start(formToken(token, id));
        assertThat(this.<String>read(pay, "$.code")).isEqualTo("ONLINE_PAYMENT_NOT_REQUESTED");
    }

    @Test
    void anExpiredStripePageNeverTouchesTheOrderAndTheLinkOpensANewOne() throws Exception {
        String token = login();
        String id = customSale(token);
        requestOk(token, id, "full", null);
        String form = formToken(token, id);
        startOk(form);
        String first = openSession(id).getStripeSessionId();
        webhook("checkout.session.expired", first, "unpaid", 0);

        assertThat(payments.findByStripeSessionId(first).orElseThrow().getStatus()).isEqualTo(OnlinePaymentStatus.EXPIRED);
        order(token, id).andExpect(jsonPath("$.status").value("ACTIVE"))
                .andExpect(jsonPath("$.onlinePayment.amountDue").value(50.0));
        startOk(form);
        assertThat(openSession(id).getStripeSessionId()).isNotEqualTo(first);
    }

    @Test
    void cancellingClosesTheStripePageAndTheLink() throws Exception {
        String token = login();
        String id = customSale(token);
        requestOk(token, id, "full", null);
        String form = formToken(token, id);
        startOk(form);
        String session = openSession(id).getStripeSessionId();
        mvc.perform(post("/api/orders/" + id + "/cancel").header("Authorization", bearer(token))).andExpect(status().is2xxSuccessful());

        verify(stripe, atLeastOnce()).expireOrReconcile(session);
        MvcResult view = mvc.perform(get("/api/pay/" + form)).andReturn();
        assertThat(view.getResponse().getStatus()).isEqualTo(404);
        assertThat(this.<String>read(view, "$.code")).isEqualTo("FORM_CANCELLED");
    }

    @Test
    void aPaymentNotMadeWithin48HoursNeedsAttention() throws Exception {
        String token = login();
        String id = customSale(token);
        var withPhoto = orders.findById(UUID.fromString(id)).orElseThrow(); // so only the payment can bring it to attention
        withPhoto.getOrderItems().getFirst().getPhotos().add(new com.artwithgab.awg_tracking.model.PhotoRef(UUID.randomUUID(), "luna.jpg"));
        orders.saveAndFlush(withPhoto);
        requestOk(token, id, "full", null);
        String code = orders.findById(UUID.fromString(id)).orElseThrow().getCode();
        mvc.perform(get("/api/orders/attention").header("Authorization", bearer(token)))
                .andExpect(jsonPath("$[?(@.code=='" + code + "')]").isEmpty());

        var stored = orders.findById(UUID.fromString(id)).orElseThrow();
        stored.setOnlinePaymentRequestedAt(clock.instant().minus(Duration.ofHours(49)));
        orders.saveAndFlush(stored);
        mvc.perform(get("/api/orders/attention").header("Authorization", bearer(token)))
                .andExpect(jsonPath("$[?(@.code=='" + code + "')].awaitingOnlinePayment").value(true));
        order(token, id).andExpect(jsonPath("$.onlinePayment.overdue").value(true))
                .andExpect(jsonPath("$.status").value("ACTIVE"));
    }

    @Test
    void theJobRecordsAPaymentWhoseWebhookWasLost() throws Exception {
        String token = login();
        String id = customSale(token);
        requestOk(token, id, "full", null);
        startOk(formToken(token, id));
        String session = openSession(id).getStripeSessionId();
        jdbc.update("update online_payment set expires_at = ? where stripe_session_id = ?",
                Timestamp.from(clock.instant().minus(Duration.ofMinutes(10))), session);
        when(stripe.expireOrReconcile(session)).thenReturn("complete");
        when(stripe.retrieveSession(session)).thenReturn(new tools.jackson.databind.ObjectMapper().readTree(json(Map.of(
                "id", session, "status", "complete", "payment_status", "paid", "amount_total", 5000, "currency", "eur"))));

        onlinePayments.reconcile();
        order(token, id).andExpect(jsonPath("$.paymentState").value("paid"));
    }

    @Test
    void aPriceChangeClosesTheOpenPageAndTheLinkChargesTheNewAmount() throws Exception {
        String token = login();
        String id = customSale(token);
        requestOk(token, id, "full", null);
        String form = formToken(token, id);
        startOk(form);
        String first = openSession(id).getStripeSessionId();
        mvc.perform(patch("/api/orders/" + id + "/price").header("Authorization", bearer(token))
                .contentType(MediaType.APPLICATION_JSON).content(json(Map.of("chargedTotal", 40)))).andExpect(status().isOk());

        verify(stripe, atLeastOnce()).expireOrReconcile(first);
        mvc.perform(get("/api/pay/" + form)).andExpect(jsonPath("$.amountDue").value(40.0));
        startOk(form);
        verify(stripe).createPaymentSession(anyString(), eq(id), anyString(), any(), anyString(), eq(new BigDecimal("40.00")), any(), any());
    }

    @Test
    void aDepositThatNoLongerFitsTheTotalMustBeSetAgain() throws Exception {
        String token = login();
        String id = customSale(token);
        requestOk(token, id, "deposit", 45.0);
        mvc.perform(patch("/api/orders/" + id + "/price").header("Authorization", bearer(token))
                .contentType(MediaType.APPLICATION_JSON).content(json(Map.of("chargedTotal", 40)))).andExpect(status().isOk());
        String form = formToken(token, id);
        mvc.perform(get("/api/pay/" + form)).andExpect(jsonPath("$.state").value("changed"));
        order(token, id).andExpect(jsonPath("$.onlinePayment.depositValid").value(false));
        assertThat(this.<String>read(start(form), "$.code")).isEqualTo("ONLINE_PAYMENT_CHANGED");
    }

    @Test
    void handoverWaitsForTheOnlinePaymentUnlessItIsCollectedNow() throws Exception {
        String token = login();
        MvcResult res = sale(token, finishedItem());
        assertThat(res.getResponse().getStatus()).isEqualTo(201);
        String id = read(res, "$.id");
        requestOk(token, id, "full", null);

        MvcResult blocked = mvc.perform(patch("/api/orders/" + id + "/handed-over").header("Authorization", bearer(token))
                .contentType(MediaType.APPLICATION_JSON).content(json(Map.of("handedOver", true)))).andReturn();
        assertThat(blocked.getResponse().getStatus()).isEqualTo(409);
        assertThat(this.<String>read(blocked, "$.code")).isEqualTo("ONLINE_PAYMENT_PENDING");

        mvc.perform(patch("/api/orders/" + id + "/handed-over").header("Authorization", bearer(token))
                .contentType(MediaType.APPLICATION_JSON).content(json(Map.of("handedOver", true, "collectMethod", "cash"))))
                .andExpect(status().is2xxSuccessful());
        order(token, id).andExpect(jsonPath("$.paymentState").value("paid"))
                .andExpect(jsonPath("$.onlinePayment").doesNotExist())
                .andExpect(jsonPath("$.handedOver").value(true));
    }

    @Test
    void requestsNeedStripeAStallSaleAndStaff() throws Exception {
        String token = login();
        String id = customSale(token);
        mvc.perform(put("/api/orders/" + id + "/online-payment").contentType(MediaType.APPLICATION_JSON)
                .content(json(Map.of("mode", "full")))).andExpect(status().isUnauthorized());

        when(stripe.isConfigured()).thenReturn(false);
        MvcResult off = request(token, id, "full", null);
        assertThat(off.getResponse().getStatus()).isEqualTo(503);
        assertThat(this.<String>read(off, "$.code")).isEqualTo("ONLINE_PAYMENT_UNAVAILABLE");
        when(stripe.isConfigured()).thenReturn(true);

        setSource(id, com.artwithgab.awg_tracking.enums.OrderSource.WEB);
        MvcResult web = request(token, id, "full", null);
        assertThat(web.getResponse().getStatus()).isEqualTo(409);
        assertThat(this.<String>read(web, "$.code")).isEqualTo("WEB_ORDER");
        setSource(id, com.artwithgab.awg_tracking.enums.OrderSource.STALL);

        mvc.perform(get("/api/pay/not-a-real-token-but-long-enough")).andExpect(status().isNotFound());
        assertThat(this.<String>read(start(formToken(token, id)), "$.code")).isEqualTo("ONLINE_PAYMENT_NOT_REQUESTED");
    }

    // ─── Neon review, 2026-12-10: a payment that lands between two steps ────

    /** Every staff change to what is owed is refused while a paid page is unrecorded; the webhook records it untouched. */
    @Test
    void aPaymentThatArrivesWhileStaffChangeTheOrderIsNeverLost() throws Exception {
        String token = login();
        String id = customSale(token);
        requestOk(token, id, "full", null);
        startOk(formToken(token, id));
        String session = openSession(id).getStripeSessionId();
        when(stripe.expireOrReconcile(session)).thenReturn("complete");
        finishItem(id);

        assertCode(staff(token, patch("/api/orders/" + id + "/payment-state"), Map.of("state", "paid", "method", "cash")), 409, "ONLINE_PAYMENT_OPEN");
        assertCode(staff(token, patch("/api/orders/" + id + "/payment-state"), Map.of("state", "unpaid")), 409, "ONLINE_PAYMENT_ARRIVED");
        assertCode(staff(token, delete("/api/orders/" + id + "/online-payment"), Map.of()), 409, "ONLINE_PAYMENT_ARRIVED");
        assertCode(request(token, id, "deposit", null), 409, "ONLINE_PAYMENT_ARRIVED");
        assertCode(staff(token, patch("/api/orders/" + id + "/price"), Map.of("chargedTotal", 40)), 409, "ONLINE_PAYMENT_ARRIVED");
        assertCode(staff(token, patch("/api/orders/" + id + "/handed-over"), Map.of("handedOver", true, "collectMethod", "cash")), 409, "ONLINE_PAYMENT_ARRIVED");
        assertCode(staff(token, post("/api/orders/" + id + "/cancel"), Map.of()), 409, "ONLINE_PAYMENT_ARRIVED");
        order(token, id).andExpect(jsonPath("$.paymentState").value("unpaid"))
                .andExpect(jsonPath("$.total").value(50.0))
                .andExpect(jsonPath("$.onlinePayment.mode").value("full"));
        assertThat(openSession(id).getStripeSessionId()).isEqualTo(session);

        webhook("checkout.session.completed", session, "paid", 5000);
        order(token, id).andExpect(jsonPath("$.paymentState").value("paid"))
                .andExpect(jsonPath("$.paymentMethod").value("card"))
                .andExpect(jsonPath("$.onlinePaymentReview").value(false));
        assertThat(notifications(id, OrderNotification.Kind.ONLINE_PAID)).hasSize(1);
    }

    /** The customer paid and taps Pay again near the page's end: refused, and the payment is recorded by the webhook. */
    @Test
    void aSecondTapAfterPayingNearThePagesEndKeepsThePayment() throws Exception {
        String token = login();
        String id = customSale(token);
        requestOk(token, id, "full", null);
        String form = formToken(token, id);
        startOk(form);
        OnlinePayment open = openSession(id);
        open.setExpiresAt(clock.instant().plus(Duration.ofMinutes(5)));
        payments.saveAndFlush(open);
        when(stripe.expireOrReconcile(open.getStripeSessionId())).thenReturn("complete");

        assertCode(start(form), 409, "ONLINE_PAYMENT_DONE");
        assertThat(openSession(id).getStatus()).isEqualTo(OnlinePaymentStatus.OPEN);
        webhook("checkout.session.completed", open.getStripeSessionId(), "paid", 5000);
        order(token, id).andExpect(jsonPath("$.paymentState").value("paid"));
    }

    /** A payment under review is not payable again, cannot be collected at handover, and is resolved by staff. */
    @Test
    void aPaymentUnderReviewCanBeNeitherPaidAgainNorCollected() throws Exception {
        String token = login();
        String id = customSale(token);
        requestOk(token, id, "full", null);
        String form = formToken(token, id);
        startOk(form);
        webhook("checkout.session.completed", openSession(id).getStripeSessionId(), "paid", 100);
        finishItem(id);

        mvc.perform(get("/api/pay/" + form)).andExpect(jsonPath("$.state").value("review"));
        assertCode(start(form), 409, "ONLINE_PAYMENT_REVIEW");
        assertCode(request(token, id, "deposit", null), 409, "ONLINE_PAYMENT_REVIEW");
        assertCode(staff(token, patch("/api/orders/" + id + "/handed-over"), Map.of("handedOver", true, "collectMethod", "cash")), 409, "PAYMENT_PENDING");

        // Staff checked Stripe and records the payment by hand: review and request end together.
        staff(token, patch("/api/orders/" + id + "/payment-state"), Map.of("state", "paid", "method", "card"));
        order(token, id).andExpect(jsonPath("$.paymentState").value("paid"))
                .andExpect(jsonPath("$.onlinePaymentReview").value(false))
                .andExpect(jsonPath("$.onlinePayment").doesNotExist());
    }

    /** Gemini, second night pass: once staff resolved a review, a later payment of the same request settles normally. */
    @Test
    void aPaymentAfterAResolvedReviewIsRecorded() throws Exception {
        String token = login();
        String id = customSale(token);
        requestOk(token, id, "full", null);
        String form = formToken(token, id);
        startOk(form);
        webhook("checkout.session.completed", openSession(id).getStripeSessionId(), "paid", 100);
        order(token, id).andExpect(jsonPath("$.onlinePaymentReview").value(true));
        mvc.perform(post("/api/orders/" + id + "/reviewed").header("Authorization", bearer(token))).andExpect(status().isOk());

        startOk(form);
        webhook("checkout.session.completed", openSession(id).getStripeSessionId(), "paid", 5000);
        order(token, id).andExpect(jsonPath("$.paymentState").value("paid")).andExpect(jsonPath("$.onlinePaymentReview").value(false));
    }

    /** A correction to unpaid changes what is owed: the open page closes. An impossible deposit never reaches Stripe. */
    @Test
    void correctingThePaymentClosesTheOpenPageAndBadInputNeverReachesStripe() throws Exception {
        String token = login();
        String id = customSale(token);
        staff(token, patch("/api/orders/" + id + "/payment-state"), Map.of("state", "deposit", "method", "cash", "amountPaid", 20));
        requestOk(token, id, "full", null);
        startOk(formToken(token, id));
        String session = openSession(id).getStripeSessionId();

        org.mockito.Mockito.clearInvocations(stripe);
        MvcResult bad = staff(token, patch("/api/orders/" + id + "/payment-state"), Map.of("state", "deposit", "method", "cash", "amountPaid", 60));
        assertThat(bad.getResponse().getStatus()).isEqualTo(400);
        verify(stripe, org.mockito.Mockito.never()).expireOrReconcile(anyString());
        assertThat(openSession(id).getStripeSessionId()).isEqualTo(session);

        staff(token, patch("/api/orders/" + id + "/payment-state"), Map.of("state", "unpaid"));
        verify(stripe).expireOrReconcile(session);
        assertThat(payments.findByStripeSessionId(session).orElseThrow().getStatus()).isEqualTo(OnlinePaymentStatus.EXPIRED);
        order(token, id).andExpect(jsonPath("$.onlinePayment.amountDue").value(50.0));
    }

    /** SEPA and other delayed methods: complete but unpaid waits as processing; failure frees the link, success records. */
    @Test
    void aDelayedPaymentMethodWaitsAsProcessing() throws Exception {
        String token = login();
        String id = customSale(token);
        requestOk(token, id, "full", null);
        String form = formToken(token, id);
        startOk(form);
        String first = openSession(id).getStripeSessionId();

        webhook("checkout.session.completed", first, "unpaid", 5000, Map.of("status", "complete"));
        assertThat(payments.findByStripeSessionId(first).orElseThrow().getStatus()).isEqualTo(OnlinePaymentStatus.PROCESSING);
        mvc.perform(get("/api/pay/" + form)).andExpect(jsonPath("$.state").value("processing"));
        assertCode(start(form), 409, "ONLINE_PAYMENT_PROCESSING");
        order(token, id).andExpect(jsonPath("$.paymentState").value("unpaid"));

        webhook("checkout.session.async_payment_failed", first, "unpaid", 5000, Map.of("status", "complete"));
        assertThat(payments.findByStripeSessionId(first).orElseThrow().getStatus()).isEqualTo(OnlinePaymentStatus.EXPIRED);
        startOk(form);
        String second = openSession(id).getStripeSessionId();
        webhook("checkout.session.completed", second, "unpaid", 5000, Map.of("status", "complete"));
        webhook("checkout.session.async_payment_succeeded", second, "paid", 5000, Map.of("status", "complete"));
        order(token, id).andExpect(jsonPath("$.paymentState").value("paid"));
    }

    /** Pay-only link without an e-mail on file: Stripe asks for it and the order keeps it for the confirmation. */
    @Test
    void aPayOnlyCustomerKeepsTheEmailStripeAskedFor() throws Exception {
        String token = login();
        String id = customSale(token);
        requestOk(token, id, "full", null);
        startOk(formToken(token, id));
        webhook("checkout.session.completed", openSession(id).getStripeSessionId(), "paid", 5000,
                Map.of("customer_details", Map.of("email", "kundin@example.com")));
        assertThat(orders.findById(UUID.fromString(id)).orElseThrow().getCustomer().getEmail()).isEqualTo("kundin@example.com");
        assertThat(notifications(id, OrderNotification.Kind.ONLINE_PAID).getFirst().confirms()).isTrue();
    }

    /** Staff typed the e-mail in New sale (confirmed at once), then sent the link: the payment mail, not a second confirmation. */
    @Test
    void aSaleConfirmedAtOnceGetsThePaymentMailAfterPayingOnline() throws Exception {
        String token = login();
        String sat = dayId(token, SAT);
        String id = firstFreeSale(token, (date, start) -> Map.of("email", "kundin@example.com", "items",
                List.of(customItem(false, date, start, start + 1, "market", sat, 14.0))));
        assertThat(notifications(id, OrderNotification.Kind.SALE_CREATED).getFirst().confirms()).isTrue();
        requestOk(token, id, "full", null);
        startOk(formToken(token, id));
        webhook("checkout.session.completed", openSession(id).getStripeSessionId(), "paid", 5000);
        assertThat(notifications(id, OrderNotification.Kind.ONLINE_PAID).getFirst().confirms()).as("payment mail, not a second confirmation").isFalse();
    }

    /** A price that leaves nothing to pay ends the request, and raising it again never brings an old request back. */
    @Test
    void aPriceThatLeavesNothingToPayEndsTheRequest() throws Exception {
        String token = login();
        String id = customSale(token);
        staff(token, patch("/api/orders/" + id + "/payment-state"), Map.of("state", "deposit", "method", "cash", "amountPaid", 25));
        requestOk(token, id, "full", null);
        staff(token, patch("/api/orders/" + id + "/price"), Map.of("chargedTotal", 25));
        order(token, id).andExpect(jsonPath("$.paymentState").value("paid")).andExpect(jsonPath("$.onlinePayment").doesNotExist());
        staff(token, patch("/api/orders/" + id + "/price"), Map.of("chargedTotal", 40));
        order(token, id).andExpect(jsonPath("$.paymentState").value("deposit")).andExpect(jsonPath("$.onlinePayment").doesNotExist());
        assertThat(setStatus(token, id, "in_progress").getResponse().getStatus()).isEqualTo(204);

        String free = customSale(token);
        requestOk(token, free, "full", null);
        staff(token, patch("/api/orders/" + free + "/price"), Map.of("chargedTotal", 0));
        order(token, free).andExpect(jsonPath("$.onlinePayment").doesNotExist());
        assertThat(setStatus(token, free, "in_progress").getResponse().getStatus()).isEqualTo(204);
    }

    /** An open online deposit no longer stops an item from moving to Post (owner, 2026-12-11). */
    @Test
    void anItemCanMoveToPostWithAnOnlineDepositOpen() throws Exception {
        String token = login();
        String id = customSale(token);
        requestOk(token, id, "deposit", null);
        MvcResult moved = staff(token, patch("/api/orders/" + id + "/items/" + itemId(id) + "/handoff"), Map.of("postDate", WED));
        assertThat(moved.getResponse().getStatus()).as(moved.getResponse().getContentAsString()).isLessThan(300);
        order(token, id).andExpect(jsonPath("$.onlinePayment.mode").value("deposit"));
    }

    /** A paid Send link session with no record (e.g. after a restore) puts its order in review instead of being lost. */
    @Test
    void aPaidSessionWithoutARecordPutsItsOrderInReview() throws Exception {
        String token = login();
        String id = customSale(token);
        webhook("checkout.session.completed", "cs_test_unknown_after_restore", "paid", 5000,
                Map.of("metadata", Map.of("purpose", "send_link", "orderId", id)));
        order(token, id).andExpect(jsonPath("$.onlinePaymentReview").value(true));
    }


    /** Collecting at a partial handover ends the request; a customer who never got the confirmation gets it then. */
    @Test
    void collectingAtAPartialHandoverSendsTheHeldConfirmation() throws Exception {
        String token = login();
        String sat = dayId(token, SAT);
        String piece = readyMarketPiece();
        String id = firstFreeSale(token, (date, start) -> {
            Map<String, Object> finished = new HashMap<>(finishedItem());
            finished.put("marketOrnamentId", piece);
            return Map.of("items", List.of(customItem(false, date, start, start + 1, "market", sat, 14.0), finished));
        });
        var stored = orders.findById(UUID.fromString(id)).orElseThrow();
        stored.getCustomer().setEmail("kundin@example.com"); // added by staff later, never confirmed
        String finishedId = stored.getOrderItems().stream()
                .filter(i -> i.getItemKind() != com.artwithgab.awg_tracking.enums.ItemKind.CUSTOM).findFirst().orElseThrow().getId().toString();
        orders.saveAndFlush(stored);
        requestOk(token, id, "full", null);

        MvcResult res = staff(token, patch("/api/orders/" + id + "/handed-over"),
                Map.of("handedOver", true, "itemIds", List.of(finishedId), "collectMethod", "cash"));
        assertThat(res.getResponse().getStatus()).as(res.getResponse().getContentAsString()).isLessThan(300);
        order(token, id).andExpect(jsonPath("$.paymentState").value("paid")).andExpect(jsonPath("$.onlinePayment").doesNotExist());
        assertThat(notifications(id, OrderNotification.Kind.ORDER_CONFIRMED)).hasSize(1);
        assertThat(notifications(id, OrderNotification.Kind.ORDER_CONFIRMED).getFirst().confirms()).isTrue();
    }


    // ─── Neon review, second pass ───────────────────────────────────────────

    /** Neon, third pass: a delayed payment on its way shows, but never locks staff out; money after their change goes to review. */
    @Test
    void aDelayedPaymentOnItsWayShowsButNeverLocksStaffOut() throws Exception {
        String token = login();
        String id = customSale(token);
        requestOk(token, id, "full", null);
        String form = formToken(token, id);
        startOk(form);
        String session = openSession(id).getStripeSessionId();
        webhook("checkout.session.completed", session, "unpaid", 5000, Map.of("status", "complete"));
        order(token, id).andExpect(jsonPath("$.onlinePayment.processing").value(true));
        mvc.perform(get("/api/pay/" + form)).andExpect(jsonPath("$.state").value("processing"));
        assertCode(start(form), 409, "ONLINE_PAYMENT_PROCESSING");

        // The customer pays cash at pickup meanwhile; the bank payment then arrives: kept for review, never lost.
        finishItem(id);
        MvcResult cash = staff(token, patch("/api/orders/" + id + "/handed-over"), Map.of("handedOver", true, "collectMethod", "cash"));
        assertThat(cash.getResponse().getStatus()).as(cash.getResponse().getContentAsString()).isBetween(200, 299);
        webhook("checkout.session.async_payment_succeeded", session, "paid", 5000, Map.of("status", "complete"));
        order(token, id).andExpect(jsonPath("$.paymentState").value("paid")).andExpect(jsonPath("$.onlinePaymentReview").value(true));
    }

    /** Staff can send a new link after stopping: a delayed payment of the old request no longer holds the customer's link. */
    @Test
    void aNewRequestIsNotHeldByAnOldDelayedPayment() throws Exception {
        String token = login();
        String id = customSale(token);
        requestOk(token, id, "full", null);
        String form = formToken(token, id);
        startOk(form);
        String old = openSession(id).getStripeSessionId();
        webhook("checkout.session.completed", old, "unpaid", 5000, Map.of("status", "complete"));
        // The test clock is frozen: the old page was opened before the new request, as it is in real time.
        OnlinePayment oldRow = payments.findByStripeSessionId(old).orElseThrow();
        oldRow.setCreatedAt(clock.instant().minus(Duration.ofHours(1)));
        payments.saveAndFlush(oldRow);
        assertThat(staff(token, delete("/api/orders/" + id + "/online-payment"), Map.of()).getResponse().getStatus()).isEqualTo(200);
        requestOk(token, id, "full", null);
        startOk(form);
    }

    /** The job records a delayed payment whose webhook was lost; one unconfirmed after the limit is reviewed, and its money is still recorded if it comes. */
    @Test
    void theJobFollowsDelayedPaymentsAndLateMoneyIsStillRecorded() throws Exception {
        String token = login();
        String id = customSale(token);
        requestOk(token, id, "full", null);
        startOk(formToken(token, id));
        String session = openSession(id).getStripeSessionId();
        webhook("checkout.session.completed", session, "unpaid", 5000, Map.of("status", "complete"));
        when(stripe.retrieveSession(session)).thenReturn(session("complete", "paid"));
        onlinePayments.reconcile();
        order(token, id).andExpect(jsonPath("$.paymentState").value("paid"));

        String other = customSale(token);
        requestOk(token, other, "full", null);
        startOk(formToken(token, other));
        String stuckId = openSession(other).getStripeSessionId();
        webhook("checkout.session.completed", stuckId, "unpaid", 5000, Map.of("status", "complete"));
        OnlinePayment stuck = payments.findByStripeSessionId(stuckId).orElseThrow();
        stuck.setCreatedAt(clock.instant().minus(OnlinePaymentService.PROCESSING_LIMIT).minus(Duration.ofHours(1)));
        payments.saveAndFlush(stuck);
        when(stripe.retrieveSession(stuckId)).thenReturn(session("complete", "unpaid"));
        onlinePayments.reconcile();
        order(token, other).andExpect(jsonPath("$.onlinePaymentReview").value(true));

        // Day 11: the bank payment arrives after all; the order still owes it, so it is recorded.
        webhook("checkout.session.async_payment_succeeded", stuckId, "paid", 5000, Map.of("status", "complete"));
        order(token, other).andExpect(jsonPath("$.paymentState").value("paid"));
    }

    /** Owner, 2026-12-10: a personalised ornament still without photos two days before painting shows in Needs attention. */
    @Test
    void anOrnamentWithoutPhotosShowsTwoDaysBeforePainting() throws Exception {
        String token = login();
        String id = customSale(token);
        var stored = orders.findById(UUID.fromString(id)).orElseThrow();
        var item = stored.getOrderItems().getFirst();
        java.time.LocalDate today = java.time.LocalDate.now(clock);
        item.setPaintStart(today.plusDays(2).atTime(10, 0));
        item.setPaintEnd(today.plusDays(2).atTime(11, 0));
        orders.saveAndFlush(stored);
        mvc.perform(get("/api/orders/attention").header("Authorization", bearer(token)))
                .andExpect(jsonPath("$[?(@.id=='" + id + "')].photosMissingPaintDate").value(today.plusDays(2).toString()));

        item.setPaintStart(today.plusDays(3).atTime(10, 0));
        item.setPaintEnd(today.plusDays(3).atTime(11, 0));
        orders.saveAndFlush(stored);
        mvc.perform(get("/api/orders/attention").header("Authorization", bearer(token)))
                .andExpect(jsonPath("$[?(@.id=='" + id + "')]").isEmpty());

        // With a photo it no longer needs attention.
        item.setPaintStart(today.plusDays(1).atTime(10, 0));
        item.setPaintEnd(today.plusDays(1).atTime(11, 0));
        item.getPhotos().add(new com.artwithgab.awg_tracking.model.PhotoRef(UUID.randomUUID(), "luna.jpg"));
        orders.saveAndFlush(stored);
        mvc.perform(get("/api/orders/attention").header("Authorization", bearer(token)))
                .andExpect(jsonPath("$[?(@.id=='" + id + "')]").isEmpty());
    }

    /** One session that fails in the job does not stop (or undo) the others: each runs on its own. */
    @Test
    void theJobReconcilesEachSessionOnItsOwn() throws Exception {
        String token = login();
        String a = customSale(token);
        String b = customSale(token);
        for (String id : List.of(a, b)) {
            requestOk(token, id, "full", null);
            startOk(formToken(token, id));
            jdbc.update("update online_payment set expires_at = ? where stripe_session_id = ?",
                    Timestamp.from(clock.instant().minus(Duration.ofMinutes(10))), openSession(id).getStripeSessionId());
        }
        String failing = openSession(a).getStripeSessionId();
        String fine = openSession(b).getStripeSessionId();
        when(stripe.expireOrReconcile(failing)).thenThrow(new StripeClient.PaymentProviderException());
        onlinePayments.reconcile();
        assertThat(payments.findByStripeSessionId(fine).orElseThrow().getStatus()).isEqualTo(OnlinePaymentStatus.EXPIRED);
    }

    /** Stripe unreachable: the staff change is refused (502), so no page stays open behind a changed order. */
    @Test
    void aStaffChangeIsRefusedWhenStripeCannotCloseTheOpenPage() throws Exception {
        String token = login();
        String id = customSale(token);
        requestOk(token, id, "full", null);
        String form = formToken(token, id);
        startOk(form);
        String session = openSession(id).getStripeSessionId();
        when(stripe.expireOrReconcile(session)).thenThrow(new StripeClient.PaymentProviderException());

        MvcResult res = staff(token, patch("/api/orders/" + id + "/price"), Map.of("chargedTotal", 40));
        assertThat(res.getResponse().getStatus()).isEqualTo(502);
        order(token, id).andExpect(jsonPath("$.total").value(50.0)).andExpect(jsonPath("$.onlinePayment.mode").value("full"));

        // The pay page never opens a second page while the first cannot be closed.
        when(stripe.retrieveSession(session)).thenReturn(session("expired", "unpaid"));
        org.mockito.Mockito.clearInvocations(stripe);
        assertThat(start(form).getResponse().getStatus()).isEqualTo(502);
        verify(stripe, org.mockito.Mockito.never()).createPaymentSession(anyString(), anyString(), anyString(), any(), anyString(), any(), any(), any());
    }

    /** A page Stripe no longer has open (closed behind a rolled-back change) is replaced, never handed out again. */
    @Test
    void aPageStripeClosedIsReplacedInsteadOfHandedOutAgain() throws Exception {
        String token = login();
        String id = customSale(token);
        requestOk(token, id, "full", null);
        String form = formToken(token, id);
        String first = startOk(form);
        when(stripe.retrieveSession(openSession(id).getStripeSessionId())).thenReturn(session("expired", "unpaid"));
        assertThat(startOk(form)).isNotEqualTo(first);
    }

    /** Review outlives the request: the pay page says so even when nothing is requested any more. */
    @Test
    void reviewIsShownEvenWithoutAnOpenRequest() throws Exception {
        String token = login();
        String id = customSale(token);
        String form = formToken(token, id);
        webhook("checkout.session.completed", "cs_test_lost_row", "paid", 5000,
                Map.of("metadata", Map.of("purpose", "send_link", "orderId", id)));
        mvc.perform(get("/api/pay/" + form)).andExpect(jsonPath("$.state").value("review"));
        assertCode(start(form), 409, "ONLINE_PAYMENT_REVIEW");
    }


    /** Neon note: staff typed the e-mail and Post address in New sale (confirmed at once); a new address on the first form is confirmed. */
    @Test
    void aNewAddressOnTheFirstFormIsConfirmedWhenTheOrderWasAlreadyConfirmed() throws Exception {
        String token = login();
        String id = firstFreeSale(token, (date, start) -> {
            var item = customItem(false, date, start, start + 1, "post", null, null);
            item.put("address", LINZ);
            return Map.of("email", "kundin@example.com", "items", List.of(item));
        });
        String form = formToken(token, id);
        Map<String, Object> payload = Map.of("customerName", "Maria Muster", "phone", "+43 660 1234567", "email", "kundin@example.com",
                "address", Map.of("line1", "Landstraße 5", "postalCode", "4020", "city", "Linz"),
                "items", List.of(Map.of("orderItemId", itemId(id), "petName", "Bella", "photos", List.of(Map.of("id", "p1", "name", "bella.jpg")))));
        var req = multipart("/api/forms/" + form)
                .file(new org.springframework.mock.web.MockMultipartFile("payload", "payload", "application/json", json(payload).getBytes()))
                .file(new org.springframework.mock.web.MockMultipartFile("photo-p1", "bella.jpg", "image/jpeg", TestImages.jpeg()));
        MvcResult res = mvc.perform(withIp(req)).andReturn();
        assertThat(res.getResponse().getStatus()).as(res.getResponse().getContentAsString()).isEqualTo(200);
        assertThat(notifications(id, OrderNotification.Kind.FORM_COMPLETED).getFirst().confirms()).isFalse();
        assertThat(notifications(id, OrderNotification.Kind.ADDRESS_CHANGED)).hasSize(1);
    }

}
