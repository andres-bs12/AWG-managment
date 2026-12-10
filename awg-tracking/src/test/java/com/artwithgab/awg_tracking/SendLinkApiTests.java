package com.artwithgab.awg_tracking;

import com.artwithgab.awg_tracking.enums.OnlinePaymentStatus;
import com.artwithgab.awg_tracking.model.OnlinePayment;
import com.artwithgab.awg_tracking.payment.StripeClient;
import com.artwithgab.awg_tracking.repository.OnlinePaymentRepository;
import com.artwithgab.awg_tracking.repository.OrderRepository;
import com.artwithgab.awg_tracking.service.OnlinePaymentService;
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
        String event = json(Map.of("type", type, "data", Map.of("object", Map.of("id", sessionId, "payment_status", paymentStatus,
                "amount_total", cents, "currency", "eur", "metadata", Map.of("purpose", "send_link")))));
        mvc.perform(post("/api/shop/stripe/webhook").header("Stripe-Signature", "t=1,v1=00")
                .contentType(MediaType.APPLICATION_JSON).content(event)).andExpect(status().isOk());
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

    @Test
    void ordersSentByPostArePaidInFull() throws Exception {
        String token = login();
        String id = postSale(token);
        MvcResult deposit = request(token, id, "deposit", null);
        assertThat(deposit.getResponse().getStatus()).isEqualTo(400);
        assertThat(this.<String>read(deposit, "$.code")).isEqualTo("ONLINE_DEPOSIT_POST");
        requestOk(token, id, "full", null);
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

    @Test
    void aPaymentRecordedAtTheStallEndsTheRequestAndALatePaymentGoesToReview() throws Exception {
        String token = login();
        String id = customSale(token);
        requestOk(token, id, "full", null);
        startOk(formToken(token, id));
        String session = openSession(id).getStripeSessionId();

        mvc.perform(patch("/api/orders/" + id + "/payment-state").header("Authorization", bearer(token))
                        .contentType(MediaType.APPLICATION_JSON).content(json(Map.of("state", "paid", "method", "cash"))))
                .andExpect(status().isOk()).andExpect(jsonPath("$.onlinePayment").doesNotExist());
        verify(stripe, atLeastOnce()).expireOrReconcile(session);
        assertThat(payments.findByStripeSessionId(session).orElseThrow().getStatus()).isEqualTo(OnlinePaymentStatus.EXPIRED);

        // The customer paid on the Stripe page in the same minute: paid twice, staff refunds one.
        webhook("checkout.session.completed", session, "paid", 5000);
        assertThat(payments.findByStripeSessionId(session).orElseThrow().getStatus()).isEqualTo(OnlinePaymentStatus.REVIEW);
        order(token, id).andExpect(jsonPath("$.paymentMethod").value("cash"))
                .andExpect(jsonPath("$.onlinePaymentReview").value(true));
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
}
