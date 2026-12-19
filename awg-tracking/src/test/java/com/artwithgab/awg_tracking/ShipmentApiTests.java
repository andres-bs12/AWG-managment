package com.artwithgab.awg_tracking;

import com.artwithgab.awg_tracking.enums.PaymentState;
import com.artwithgab.awg_tracking.enums.ProductionStatus;
import com.artwithgab.awg_tracking.repository.OrderRepository;
import com.artwithgab.awg_tracking.service.PostTrackingService;
import com.artwithgab.awg_tracking.support.PostTrackingClient;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.MediaType;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;

import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** Sent and Delivered lists fed by post.at (2026-12-18). post.at itself is replaced by a mock. */
@TestPropertySource(properties = {
        // Own database: a mocked bean starts another Spring context (see AGENTS.md, Pruebas).
        "spring.datasource.url=jdbc:h2:mem:awg-shipments;MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE;DEFAULT_NULL_ORDERING=HIGH;DB_CLOSE_DELAY=-1",
        "awg.post-tracking.pause-ms=0"
})
@org.springframework.test.context.event.RecordApplicationEvents
class ShipmentApiTests extends ApiTestSupport {
    private static final Map<String, String> LINZ = Map.of("line1", "Hauptplatz 1", "postalCode", "4020", "city", "Linz");

    @MockitoBean PostTrackingClient post;
    @Autowired OrderRepository orders;
    @Autowired PostTrackingService tracking;
    @Autowired Clock clock;
    @Autowired org.springframework.jdbc.core.JdbcTemplate jdbc;
    @jakarta.persistence.PersistenceContext jakarta.persistence.EntityManager entityManager;
    @Autowired org.springframework.test.context.event.ApplicationEvents events;
    @org.springframework.test.context.bean.override.mockito.MockitoSpyBean com.artwithgab.awg_tracking.service.NotificationService notifications;

    /** The service is shared by the tests and the clock stands still: "checked less than two minutes ago" would skip a check. */
    @org.junit.jupiter.api.BeforeEach
    void forgetTheLastCheck() {
        org.springframework.test.util.ReflectionTestUtils.setField(tracking, "lastRun", null);
        org.springframework.test.util.ReflectionTestUtils.setField(tracking, "failedRounds", 0);
    }

    /** How many events of this kind were published for the order (customer e-mails hang on them). */
    private long published(String orderId, com.artwithgab.awg_tracking.service.OrderNotification.Kind kind) {
        return events.stream(com.artwithgab.awg_tracking.service.OrderNotification.class)
                .filter(e -> e.kind() == kind && orderId.equals(e.orderId())).count();
    }

    private String postOrder(String token) throws Exception {
        return postOrder(token, WED, 10.0);
    }

    private String postOrder(String token, String date, double start) throws Exception {
        var item = customItem(false, date, start, start + 1, "post", null, null);
        item.put("address", LINZ);
        String id = saleOk(token, item);
        var order = orders.findById(UUID.fromString(id)).orElseThrow();
        order.getOrderItems().forEach(i -> i.setProductionStatus(ProductionStatus.FINISHED));
        order.setPaymentState(PaymentState.PAID);
        order.setAmountPaid(order.getTotal());
        // A customer who can be written to; the one without an address has a test of their own.
        order.getCustomer().setEmail("c" + id.substring(0, 8) + "@example.com");
        return id;
    }

    private void ship(String token, String id, String number) throws Exception {
        mvc.perform(patch("/api/orders/" + id + "/handed-over").header("Authorization", bearer(token))
                        .contentType(MediaType.APPLICATION_JSON).content(json(Map.of("handedOver", true, "trackingNumber", number))))
                .andExpect(status().isNoContent());
    }

    private static PostTrackingClient.Lookup state(String key, String label, String at) {
        return new PostTrackingClient.Lookup(true, new PostTrackingClient.Status(key, label, "PLZ 1210", at == null ? null : Instant.parse(at)));
    }

    private static final PostTrackingClient.Lookup DOWN = new PostTrackingClient.Lookup(false, null);

    @Test
    void listsAreStaffOnly() throws Exception {
        mvc.perform(withIp(get("/api/shipments"))).andExpect(status().isUnauthorized());
        mvc.perform(withIp(post("/api/shipments/check"))).andExpect(status().isUnauthorized());
    }

    @Test
    void aParcelMovesFromSentToDeliveredAndIsNotCheckedAfterwards() throws Exception {
        String token = login();
        String id = postOrder(token);
        ship(token, id, "1801213003485420122010");

        mvc.perform(get("/api/shipments").header("Authorization", bearer(token)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.sent.length()").value(1))
                .andExpect(jsonPath("$.sent[0].trackingUrl").value("https://www.post.at/s/sendungsdetails?snr=1801213003485420122010"))
                .andExpect(jsonPath("$.sent[0].city").value("4020 Linz"))
                .andExpect(jsonPath("$.sent[0].status").doesNotExist())
                .andExpect(jsonPath("$.sent[0].attention").value(false))
                .andExpect(jsonPath("$.delivered.length()").value(0));

        when(post.fetch("1801213003485420122010")).thenReturn(state("readyForPickUp", "Abholbereit", "2026-11-24T08:00:00Z"));
        mvc.perform(post("/api/shipments/check").header("Authorization", bearer(token)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.sent[0].status").value("At post office"))
                .andExpect(jsonPath("$.sent[0].statusPlace").value("PLZ 1210"))
                // The customer was e-mailed: nothing for staff to do yet.
                .andExpect(jsonPath("$.sent[0].mail").value("pickup"))
                .andExpect(jsonPath("$.sent[0].attention").value(false));

        // Same state again: stored, but nothing to tell the owner.
        assertThat(tracking.check(false)).isEmpty();

        when(post.fetch("1801213003485420122010")).thenReturn(state("delivered", "Zugestellt", "2026-11-24T08:30:00Z"));
        var changes = tracking.check(false);
        assertThat(changes).singleElement().satisfies(change -> {
            assertThat(change.after()).isEqualTo("Delivered");
            assertThat(change.before()).isEqualTo("At post office");
        });
        mvc.perform(get("/api/shipments").header("Authorization", bearer(token)))
                .andExpect(jsonPath("$.sent.length()").value(0))
                .andExpect(jsonPath("$.delivered[0].deliveredAt").value("2026-11-24T08:30:00Z"))
                .andExpect(jsonPath("$.delivered[0].attention").value(false));

        org.mockito.Mockito.clearInvocations(post);
        assertThat(tracking.check(false)).isEmpty();
        verify(post, never()).fetch(anyString());
    }

    @Test
    void aNewTrackingNumberForgetsTheOldStateAndABlankOneNeverWipesIt() throws Exception {
        String token = login();
        String id = postOrder(token);
        ship(token, id, "1801213003485420122010");
        when(post.fetch(anyString())).thenReturn(state("delivered", "Zugestellt", "2026-11-24T08:30:00Z"));
        tracking.check(false);
        assertThat(orders.findById(UUID.fromString(id)).orElseThrow().getPostDeliveredAt()).isNotNull();

        ship(token, id, "1801213003485430121034");
        var order = orders.findById(UUID.fromString(id)).orElseThrow();
        assertThat(order.getPostDeliveredAt()).isNull();
        assertThat(order.getPostStatusKey()).isNull();

        handOver(token, id, Map.of("handedOver", true, "trackingNumber", " ")).andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("POST_NUMBER_REQUIRED"));
        mvc.perform(get("/api/shipments").header("Authorization", bearer(token)))
                .andExpect(jsonPath("$.sent[0].trackingNumber").value("1801213003485430121034"))
                .andExpect(jsonPath("$.sent[0].attention").value(false));
    }

    @Test
    void anUnreachableTrackingKeepsTheLastStateAndCountsLateParcels() throws Exception {
        String token = login();
        String id = postOrder(token);
        ship(token, id, "1801213003485420122010");
        when(post.fetch(anyString())).thenReturn(state("inDistribution", "In Verteilung", "2026-11-24T07:00:00Z"));
        tracking.check(false);
        Instant checked = orders.findById(UUID.fromString(id)).orElseThrow().getPostCheckedAt();
        when(post.fetch(anyString())).thenReturn(DOWN);
        assertThat(tracking.check(false)).isEmpty();
        var stored = orders.findById(UUID.fromString(id)).orElseThrow();
        assertThat(stored.getPostStatusKey()).isEqualTo("inDistribution");
        // A failed lookup is not a check.
        assertThat(stored.getPostCheckedAt()).isEqualTo(checked);

        // A second parcel whose Post day has passed and that is still at home.
        String late = postOrder(token);
        orders.findById(UUID.fromString(late)).orElseThrow().getOrderItems()
                .forEach(i -> i.setHandoffDate(LocalDate.now(clock).minusDays(1)));
        mvc.perform(get("/api/shipments").header("Authorization", bearer(token)))
                .andExpect(jsonPath("$.lateToShip").value(1))
                .andExpect(jsonPath("$.sent.length()").value(1))
                .andExpect(jsonPath("$.sent[0].status").value("On the way"));
    }

    @Test
    void takingTheParcelBackForgetsWhatPostSaidSoItIsFollowedAgain() throws Exception {
        String token = login();
        String id = postOrder(token);
        ship(token, id, "1801213003485420122010");
        when(post.fetch(anyString())).thenReturn(state("delivered", "Zugestellt", "2026-11-24T08:30:00Z"));
        tracking.check(false);
        mvc.perform(patch("/api/orders/" + id + "/handed-over").header("Authorization", bearer(token))
                        .contentType(MediaType.APPLICATION_JSON).content(json(Map.of("handedOver", false))))
                .andExpect(status().isNoContent());
        var order = orders.findById(UUID.fromString(id)).orElseThrow();
        assertThat(order.getPostDeliveredAt()).isNull();
        assertThat(order.getPostStatusKey()).isNull();
        // Sent again with the same number (the dialog pre-fills it): back in Sent, followed again.
        ship(token, id, "1801213003485420122010");
        mvc.perform(get("/api/shipments").header("Authorization", bearer(token)))
                .andExpect(jsonPath("$.sent.length()").value(1))
                .andExpect(jsonPath("$.delivered.length()").value(0));
    }

    @Test
    void threeFailuresInARowStopTheRound() throws Exception {
        String token = login();
        jdbc.update("update inventory set quantity = 50");
        String[][] sessions = { { WED, "10" }, { WED, "11" }, { "2026-11-26", "10" }, { "2026-11-26", "11" } };
        for (int n = 0; n < sessions.length; n++) {
            ship(token, postOrder(token, sessions[n][0], Double.parseDouble(sessions[n][1])), "180121300348542012201" + n);
        }
        when(post.fetch(anyString())).thenReturn(DOWN);
        tracking.check(false);
        verify(post, org.mockito.Mockito.times(3)).fetch(anyString());
    }

    private static PostTrackingClient.Lookup said(String key, String label, String at, String detail) {
        return new PostTrackingClient.Lookup(true, new PostTrackingClient.Status(key, label, "PLZ 1210", Instant.parse(at), detail));
    }

    private static final com.artwithgab.awg_tracking.service.OrderNotification.Kind PICKUP = com.artwithgab.awg_tracking.service.OrderNotification.Kind.POST_PICKUP;
    private static final com.artwithgab.awg_tracking.service.OrderNotification.Kind NUMBER = com.artwithgab.awg_tracking.service.OrderNotification.Kind.POST_TRACKING;
    private static final com.artwithgab.awg_tracking.service.OrderNotification.Kind CORRECTED = com.artwithgab.awg_tracking.service.OrderNotification.Kind.POST_TRACKING_CORRECTED;
    private static final com.artwithgab.awg_tracking.service.OrderNotification.Kind ARRIVED = com.artwithgab.awg_tracking.service.OrderNotification.Kind.POST_DELIVERED;
    private static final com.artwithgab.awg_tracking.service.OrderNotification.Kind SHIPPED = com.artwithgab.awg_tracking.service.OrderNotification.Kind.POST_SHIPPED;

    private void undo(String token, String id) throws Exception {
        mvc.perform(patch("/api/orders/" + id + "/handed-over").header("Authorization", bearer(token))
                        .contentType(MediaType.APPLICATION_JSON).content(json(Map.of("handedOver", false))))
                .andExpect(status().isNoContent());
    }

    @Test
    void theCustomerIsToldOnceThatTheParcelWaitsEvenWhenStaffUndoAndRedoTheHandOver() throws Exception {
        String token = login();
        String id = postOrder(token);
        ship(token, id, "1801213003485420122010");
        when(post.fetch(anyString())).thenReturn(state("inDelivery", "In Zustellung", "2026-11-24T07:00:00Z"));
        tracking.check(false);
        // The number travelled in "on its way": nothing more to say while the parcel moves.
        assertThat(published(id, PICKUP) + published(id, NUMBER) + published(id, CORRECTED)).isZero();

        when(post.fetch(anyString())).thenReturn(state("readyForPickUp", "Abholbereit", "2026-11-24T07:30:00Z"));
        tracking.check(false);
        tracking.check(false);
        assertThat(published(id, PICKUP)).isEqualTo(1);
        mvc.perform(get("/api/shipments").header("Authorization", bearer(token)))
                .andExpect(jsonPath("$.sent[0].reason").doesNotExist())
                .andExpect(jsonPath("$.sent[0].mail").value("pickup"))
                .andExpect(jsonPath("$.sent[0].mailAt").value("2026-11-24T08:00:00Z"));

        // Same parcel, same number: a mistaken undo and a new hand-over do not write to the customer again.
        undo(token, id);
        ship(token, id, "1801213003485420122010");
        tracking.check(false);
        assertThat(published(id, PICKUP)).isEqualTo(1);
        assertThat(published(id, NUMBER) + published(id, CORRECTED)).isZero();
    }

    @Test
    void aCorrectedNumberGoesToTheCustomerOnceTheParcelIsKnown() throws Exception {
        String token = login();
        String id = postOrder(token);
        // "On its way" carries the number typed at the Post counter.
        ship(token, id, "RR123456770AT");
        assertThat(published(id, SHIPPED)).isEqualTo(1);

        // It was a typo, and the fix a minute later had one too: saving sends nothing by itself.
        ship(token, id, "RR123456780AT");
        ship(token, id, "RR123456785AT");
        assertThat(published(id, NUMBER) + published(id, CORRECTED)).isZero();
        // post.at does not know the number yet: still nothing.
        when(post.fetch("RR123456785AT")).thenReturn(new PostTrackingClient.Lookup(true, null));
        tracking.check(false);
        assertThat(published(id, CORRECTED)).isZero();

        when(post.fetch("RR123456785AT")).thenReturn(state("deliveryHandOver", "Aufgegeben", "2026-11-24T07:00:00Z"));
        tracking.check(false);
        tracking.check(false);
        assertThat(published(id, CORRECTED)).isEqualTo(1);
        // The same number in other letters is the same number.
        ship(token, id, "rr123456785at");
        tracking.check(false);
        assertThat(published(id, CORRECTED)).isEqualTo(1);

        // Wrong again: the right one goes as one more correction, once.
        ship(token, id, "RR123456799AT");
        when(post.fetch("RR123456799AT")).thenReturn(state("inDistribution", "In Verteilung", "2026-11-24T07:30:00Z"));
        tracking.check(false);
        tracking.check(false);
        assertThat(published(id, CORRECTED)).isEqualTo(2);
        assertThat(published(id, NUMBER)).isZero();
        assertThat(published(id, SHIPPED)).isEqualTo(1);
    }

    @Test
    void aNumberCorrectedForAParcelThatAlreadyArrivedIsNotMailed() throws Exception {
        String token = login();
        String id = postOrder(token);
        ship(token, id, "RR123456770AT");
        ship(token, id, "RR123456785AT");
        // Corrected from the receipt late: post.at says it was delivered last week.
        when(post.fetch(anyString())).thenReturn(said("delivered", "Zugestellt", "2026-11-17T10:00:00Z", "Sendung an Empfänger∗in übergeben"));
        tracking.check(false);
        assertThat(published(id, NUMBER) + published(id, CORRECTED) + published(id, ARRIVED) + published(id, PICKUP)).isZero();
        mvc.perform(get("/api/shipments").header("Authorization", bearer(token)))
                .andExpect(jsonPath("$.delivered[0].statusDetail").value("Sendung an Empfänger∗in übergeben"))
                .andExpect(jsonPath("$.delivered[0].mail").doesNotExist());
    }

    @Test
    void oneMailAfterDeliveryThreeHoursLaterWhenHandedOverInPersonAndAtOnceOtherwise() throws Exception {
        String token = login();
        String inPerson = postOrder(token);
        String tooEarly = postOrder(token, WED, 11.0);
        String left = postOrder(token, WED, 12.0);
        ship(token, inPerson, "1801213003485420122010");
        ship(token, tooEarly, "1801213003485430121034");
        ship(token, left, "1801213003485440122120");
        // Now is 09:00 in Vienna (08:00 UTC).
        when(post.fetch("1801213003485420122010")).thenReturn(said("delivered", "Zugestellt", "2026-11-24T04:30:00Z", "Sendung an Empfänger∗in übergeben"));
        when(post.fetch("1801213003485430121034")).thenReturn(said("delivered", "Zugestellt", "2026-11-24T06:00:00Z", "Sendung an Empfänger∗in übergeben"));
        when(post.fetch("1801213003485440122120")).thenReturn(said("delivered", "Zugestellt", "2026-11-24T07:50:00Z", "Sendung im Briefkasten hinterlegt"));
        tracking.check(false);
        tracking.check(false);
        assertThat(published(inPerson, ARRIVED)).isEqualTo(1);
        assertThat(published(tooEarly, ARRIVED)).isZero();
        assertThat(published(left, ARRIVED)).isEqualTo(1);
        mvc.perform(get("/api/shipments").header("Authorization", bearer(token)))
                .andExpect(jsonPath("$.delivered.length()").value(3))
                .andExpect(jsonPath("$.delivered[?(@.orderId == '" + inPerson + "')].delivery").value("hand"))
                .andExpect(jsonPath("$.delivered[?(@.orderId == '" + left + "')].delivery").value("mailbox"))
                .andExpect(jsonPath("$.delivered[?(@.orderId == '" + inPerson + "')].mail").value("delivery"))
                .andExpect(jsonPath("$.delivered[?(@.orderId == '" + tooEarly + "')].mail").value(org.hamcrest.Matchers.contains((Object) null)));
    }

    @Test
    void aParcelCollectedAtThePostOfficeGetsTheQuestionLaterAndADeliveryWithoutATimeGetsNone() throws Exception {
        String token = login();
        String collected = postOrder(token);
        String undated = postOrder(token, WED, 11.0);
        ship(token, collected, "1801213003485420122010");
        ship(token, undated, "1801213003485430121034");
        when(post.fetch("1801213003485420122010")).thenReturn(state("readyForPickUp", "Abholbereit", "2026-11-23T09:00:00Z"));
        when(post.fetch("1801213003485430121034")).thenReturn(new PostTrackingClient.Lookup(true,
                new PostTrackingClient.Status("delivered", "Zugestellt", null, null, null)));
        tracking.check(false);
        assertThat(published(collected, PICKUP)).isEqualTo(1);
        // The customer fetched it one hour ago: they hold it, so the question waits its three hours.
        when(post.fetch("1801213003485420122010")).thenReturn(said("delivered", "Zugestellt", "2026-11-24T07:00:00Z", "Sendung wurde zugestellt"));
        tracking.check(false);
        assertThat(published(collected, ARRIVED)).isZero();
        mvc.perform(get("/api/shipments").header("Authorization", bearer(token)))
                .andExpect(jsonPath("$.delivered[?(@.orderId == '" + collected + "')].delivery").value("post_office"));
        // post.at gave no delivery time: it may have arrived weeks ago, nobody is asked now.
        assertThat(published(undated, ARRIVED)).isZero();
        assertThat(orders.findById(UUID.fromString(undated)).orElseThrow().getPostDeliveredAt()).isNotNull();
    }

    @Test
    void aParcelComingBackNeverTellsTheCustomerItArrivedAndStaysInSent() throws Exception {
        String token = login();
        String id = postOrder(token);
        ship(token, id, "1801213003485420122010");
        when(post.fetch(anyString())).thenReturn(said("returnToSender", "Retour", "2026-11-23T09:00:00Z", "Sendung wird an Absender∗in zurückgesendet"));
        var changes = tracking.check(false);
        assertThat(changes).singleElement().satisfies(change -> {
            assertThat(change.after()).isEqualTo("Returned (Retour)");
            assertThat(change.attention()).isTrue();
        });
        // It ends "delivered" too, but to the sender: the owner never reads a bare "Delivered" for it.
        when(post.fetch(anyString())).thenReturn(said("delivered", "Zugestellt", "2026-11-24T07:50:00Z", "Sendung wurde zugestellt"));
        assertThat(tracking.check(false)).singleElement().satisfies(change -> {
            assertThat(change.after()).isEqualTo("Returned (Delivered)");
            assertThat(change.attention()).isTrue();
        });
        assertThat(published(id, ARRIVED) + published(id, PICKUP) + published(id, NUMBER)).isZero();
        mvc.perform(get("/api/shipments").header("Authorization", bearer(token)))
                .andExpect(jsonPath("$.delivered.length()").value(0))
                .andExpect(jsonPath("$.sent[0].attention").value(true))
                .andExpect(jsonPath("$.sent[0].reason").value("returned"));

        // Sent again with a new number: a new parcel, followed and written about as usual.
        ship(token, id, "1801213003485430121034");
        when(post.fetch("1801213003485430121034")).thenReturn(state("readyForPickUp", "Abholbereit", "2026-11-24T07:55:00Z"));
        tracking.check(false);
        assertThat(published(id, PICKUP)).isEqualTo(1);
        // The pick-up e-mail carries the new number: no separate number e-mail.
        assertThat(published(id, NUMBER) + published(id, CORRECTED)).isZero();
    }

    @Test
    void twoOrdersInOneParcelWriteToTheCustomerOnce() throws Exception {
        String token = login();
        String first = postOrder(token);
        String second = postOrder(token, WED, 11.0);
        // One customer, one box.
        var a = orders.findById(UUID.fromString(first)).orElseThrow();
        var b = orders.findById(UUID.fromString(second)).orElseThrow();
        a.getCustomer().setEmail("one@example.com");
        b.getCustomer().setEmail("One@example.com ");
        a.setCreatedAt(Instant.parse("2026-11-20T10:00:00Z"));
        b.setCreatedAt(Instant.parse("2026-11-21T10:00:00Z"));
        ship(token, first, "1801213003485420122010");
        ship(token, second, "1801213003485420122010");
        when(post.fetch(anyString())).thenReturn(state("readyForPickUp", "Abholbereit", "2026-11-24T07:30:00Z"));
        tracking.check(false);
        tracking.check(false);
        // One e-mail for the parcel, whichever order wrote it; both orders know the customer was told.
        assertThat(published(first, PICKUP) + published(second, PICKUP)).isEqualTo(1);
        mvc.perform(get("/api/shipments").header("Authorization", bearer(token)))
                .andExpect(jsonPath("$.sent[0].mail").value("pickup"))
                .andExpect(jsonPath("$.sent[1].mail").value("pickup"))
                .andExpect(jsonPath("$.sent[0].attention").value(false))
                .andExpect(jsonPath("$.sent[1].attention").value(false));
        when(post.fetch(anyString())).thenReturn(said("delivered", "Zugestellt", "2026-11-24T07:50:00Z", "Sendung in Empfangsbox zugestellt"));
        tracking.check(false);
        tracking.check(false);
        // Post's own words win over "it waited at the post office": left in the parcel box, so the customer is told
        // at once, and once.
        assertThat(published(first, ARRIVED) + published(second, ARRIVED)).isEqualTo(1);
        mvc.perform(get("/api/shipments").header("Authorization", bearer(token)))
                .andExpect(jsonPath("$.delivered[0].delivery").value("parcel_box"))
                .andExpect(jsonPath("$.delivered[1].delivery").value("parcel_box"))
                .andExpect(jsonPath("$.delivered[0].mail").value("delivery"))
                .andExpect(jsonPath("$.delivered[1].mail").value("delivery"));
    }

    @Test
    void aNumberCorrectedOnTheLaterOrderFirstIsStillMailedOnce() throws Exception {
        String token = login();
        String first = postOrder(token);
        String second = postOrder(token, WED, 11.0);
        var a = orders.findById(UUID.fromString(first)).orElseThrow();
        var b = orders.findById(UUID.fromString(second)).orElseThrow();
        a.getCustomer().setEmail("one@example.com");
        b.getCustomer().setEmail("one@example.com");
        a.setCreatedAt(Instant.parse("2026-11-20T10:00:00Z"));
        b.setCreatedAt(Instant.parse("2026-11-21T10:00:00Z"));
        // One parcel, two orders, the same wrong number on both.
        ship(token, first, "RR123456770AT");
        ship(token, second, "RR123456770AT");
        when(post.fetch(anyString())).thenReturn(state("inDistribution", "In Verteilung", "2026-11-24T07:00:00Z"));
        ship(token, second, "RR123456785AT");
        tracking.check(false);
        assertThat(published(second, CORRECTED)).isEqualTo(1);
        ship(token, first, "RR123456785AT");
        tracking.check(false);
        assertThat(published(first, NUMBER) + published(first, CORRECTED)).isZero();
        assertThat(published(second, CORRECTED)).isEqualTo(1);
    }

    @Test
    void aReturnThatFinishedBetweenTwoChecksIsReadFromTheHistory() throws Exception {
        String token = login();
        String id = postOrder(token);
        ship(token, id, "1801213003485420122010");
        // post.at already says delivered; only an older event tells it went back to the sender.
        when(post.fetch(anyString())).thenReturn(new PostTrackingClient.Lookup(true,
                new PostTrackingClient.Status("delivered", "Zugestellt", "PLZ 1210", Instant.parse("2026-11-24T07:50:00Z"), "Sendung wurde zugestellt", true)));
        assertThat(tracking.check(false)).singleElement().satisfies(change -> {
            assertThat(change.after()).isEqualTo("Returned (Delivered)");
            assertThat(change.attention()).isTrue();
        });
        tracking.check(false);
        assertThat(published(id, ARRIVED)).isZero();
        mvc.perform(get("/api/shipments").header("Authorization", bearer(token)))
                .andExpect(jsonPath("$.delivered.length()").value(0))
                .andExpect(jsonPath("$.sent[0].reason").value("returned"));
        String code = orders.findById(UUID.fromString(id)).orElseThrow().getCode();
        mvc.perform(withIp(get("/api/track/" + code))).andExpect(jsonPath("$.parcelState").doesNotExist());
    }

    @Test
    void anUnknownStopOnANormalJourneyDoesNotBrandTheParcel() throws Exception {
        String token = login();
        String id = postOrder(token);
        ship(token, id, "1801213003485420122010");
        when(post.fetch(anyString())).thenReturn(said("customs", "Zollabfertigung", "2026-11-24T06:00:00Z", "Sendung in Zollabfertigung"));
        assertThat(tracking.check(false)).singleElement().matches(PostTrackingService.Change::attention);
        mvc.perform(get("/api/shipments").header("Authorization", bearer(token))).andExpect(jsonPath("$.sent[0].reason").value("unknown"));
        // It goes on as usual: no longer red, and the customer is written to again.
        when(post.fetch(anyString())).thenReturn(state("readyForPickUp", "Abholbereit", "2026-11-24T07:30:00Z"));
        assertThat(tracking.check(false)).singleElement().satisfies(change -> assertThat(change.attention()).isFalse());
        assertThat(published(id, PICKUP)).isEqualTo(1);
        when(post.fetch(anyString())).thenReturn(said("delivered", "Zugestellt", "2026-11-24T07:50:00Z", "Sendung im Briefkasten hinterlegt"));
        tracking.check(false);
        mvc.perform(get("/api/shipments").header("Authorization", bearer(token)))
                .andExpect(jsonPath("$.sent.length()").value(0))
                .andExpect(jsonPath("$.delivered[0].delivery").value("mailbox"));
        assertThat(published(id, ARRIVED)).isEqualTo(1);
    }

    @Test
    void whatTheCustomerWasToldSurvivesAClearedNumberAndStartsOnlyWithAnEMail() throws Exception {
        String token = login();
        String id = postOrder(token);
        ship(token, id, "1801213003485420122010");
        when(post.fetch(anyString())).thenReturn(state("readyForPickUp", "Abholbereit", "2026-11-24T07:30:00Z"));
        tracking.check(false);
        assertThat(published(id, PICKUP)).isEqualTo(1);
        // Undo clearing the number, then the same number again: the same parcel, nothing new to say.
        handOver(token, id, Map.of("handedOver", false, "trackingNumber", " ")).andExpect(status().isNoContent());
        assertThat(orders.findById(UUID.fromString(id)).orElseThrow().getTrackingNumber()).isNull();
        ship(token, id, "1801213003485420122010");
        tracking.check(false);
        assertThat(published(id, PICKUP)).isEqualTo(1);
        assertThat(published(id, NUMBER) + published(id, CORRECTED)).isZero();

        // No address when it left with its number: nothing was told, so a later address gets the number as news,
        // never as a correction of an e-mail that was not sent.
        String late = postOrder(token, WED, 11.0);
        orders.findById(UUID.fromString(late)).orElseThrow().getCustomer().setEmail("");
        ship(token, late, "1801213003485430121034");
        orders.findById(UUID.fromString(late)).orElseThrow().getCustomer().setEmail("late@example.com");
        when(post.fetch("1801213003485430121034")).thenReturn(state("inDistribution", "In Verteilung", "2026-11-24T07:00:00Z"));
        tracking.check(false);
        assertThat(published(late, NUMBER)).isEqualTo(1);
        assertThat(published(late, CORRECTED)).isZero();
    }

    @Test
    void theOwnerHearsOnceAboutAParcelThatDoesNotMoveOrIsNotCollected() throws Exception {
        String token = login();
        String stuck = postOrder(token);
        String waiting = postOrder(token, WED, 11.0);
        ship(token, stuck, "1801213003485420122010");
        ship(token, waiting, "1801213003485430121034");
        when(post.fetch("1801213003485420122010")).thenReturn(state("inDistribution", "In Verteilung", "2026-11-19T10:00:00Z"));
        when(post.fetch("1801213003485430121034")).thenReturn(state("readyForPickUp", "Abholbereit", "2026-11-18T10:00:00Z"));
        var changes = tracking.check(false);
        // One line per parcel, and it needs attention.
        assertThat(changes).extracting(PostTrackingService.Change::after)
                .containsExactlyInAnyOrder("On the way, no movement since 19 Nov", "At post office, still at the post office since 18 Nov");
        assertThat(changes).allMatch(PostTrackingService.Change::attention);
        // Nothing new: nothing to tell.
        assertThat(tracking.check(false)).isEmpty();
        mvc.perform(get("/api/shipments").header("Authorization", bearer(token)))
                .andExpect(jsonPath("$.sent[?(@.orderId == '" + stuck + "')].reason").value("stalled"))
                .andExpect(jsonPath("$.sent[?(@.orderId == '" + waiting + "')].reason").value("uncollected"))
                .andExpect(jsonPath("$.sent[?(@.orderId == '" + stuck + "')].attention").value(true));
        // It moves again, then stops again: that is news again.
        when(post.fetch("1801213003485420122010")).thenReturn(state("inDelivery", "In Zustellung", "2026-11-19T12:00:00Z"));
        assertThat(tracking.check(false)).extracting(PostTrackingService.Change::after).containsExactly("Out for delivery, no movement since 19 Nov");
    }

    @Test
    void theListCarriesThePersonTheAddressAndThePhone() throws Exception {
        String token = login();
        String id = postOrder(token);
        var order = orders.findById(UUID.fromString(id)).orElseThrow();
        order.getCustomer().setPhone(" +43 660 1234567 ");
        ship(token, id, "1801213003485420122010");
        mvc.perform(get("/api/shipments").header("Authorization", bearer(token)))
                .andExpect(jsonPath("$.sent[0].address").value("Hauptplatz 1 · 4020 Linz"))
                .andExpect(jsonPath("$.sent[0].phone").value("+43 660 1234567"))
                .andExpect(jsonPath("$.sent[0].customerName").isNotEmpty())
                .andExpect(jsonPath("$.sent[0].reason").doesNotExist());
    }

    @Test
    void threeRoundsWithoutAnAnswerFromPostTellTheOwnerOnce() throws Exception {
        String token = login();
        ship(token, postOrder(token), "1801213003485420122010");
        when(post.fetch(anyString())).thenReturn(DOWN);
        for (int round = 0; round < 5; round++) tracking.check(true);
        verify(notifications, org.mockito.Mockito.timeout(3000).times(1)).sendTrackingDown(anyString());
        mvc.perform(get("/api/shipments").header("Authorization", bearer(token))).andExpect(jsonPath("$.postDown").value(true));
        // An answer ends the outage; a new one is told again.
        when(post.fetch(anyString())).thenReturn(state("inDelivery", "In Zustellung", "2026-11-24T07:00:00Z"));
        tracking.check(false);
        mvc.perform(get("/api/shipments").header("Authorization", bearer(token))).andExpect(jsonPath("$.postDown").value(false));
        when(post.fetch(anyString())).thenReturn(DOWN);
        for (int round = 0; round < 3; round++) tracking.check(true);
        verify(notifications, org.mockito.Mockito.timeout(3000).times(2)).sendTrackingDown(anyString());
    }

    private org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder note(String token, String order, String note) throws Exception {
        return org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put("/api/shipments/" + order + "/note").header("Authorization", bearer(token))
                .contentType(MediaType.APPLICATION_JSON).content(json(Map.of("note", note)));
    }

    @Test
    void staffKeepANoteOnAParcelThatLeft() throws Exception {
        String token = login();
        String id = postOrder(token);
        // Still at home: the note would show nowhere.
        mvc.perform(note(token, id, "x")).andExpect(status().isConflict());
        ship(token, id, "1801213003485420122010");
        mvc.perform(withIp(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put("/api/shipments/" + id + "/note"))
                        .contentType(MediaType.APPLICATION_JSON).content(json(Map.of("note", "x"))))
                .andExpect(status().isUnauthorized());
        mvc.perform(note(token, id, "  Neighbour at door 4 took it  ")).andExpect(status().isNoContent());
        mvc.perform(get("/api/shipments").header("Authorization", bearer(token)))
                .andExpect(jsonPath("$.sent[0].note").value("Neighbour at door 4 took it"));
        mvc.perform(note(token, id, "x".repeat(301))).andExpect(status().isBadRequest());
        // The note is the staff's: a new post.at state keeps it; a blank note removes it.
        when(post.fetch(anyString())).thenReturn(state("inDelivery", "In Zustellung", "2026-11-24T07:00:00Z"));
        tracking.check(false);
        mvc.perform(get("/api/shipments").header("Authorization", bearer(token)))
                .andExpect(jsonPath("$.sent[0].note").value("Neighbour at door 4 took it"));
        mvc.perform(note(token, id, " ")).andExpect(status().isNoContent());
        mvc.perform(get("/api/shipments").header("Authorization", bearer(token)))
                .andExpect(jsonPath("$.sent[0].note").doesNotExist());

        // An order that does not travel by Post has no parcel to note; neither has a cancelled one.
        String pickup = saleOk(token, customItem(false, WED, 12.0, 13.0, "market", dayId(token, SAT), 14.0));
        mvc.perform(note(token, pickup, "x")).andExpect(status().isBadRequest());
        orders.findById(UUID.fromString(id)).orElseThrow().setStatus("CANCELLED");
        mvc.perform(note(token, id, "x")).andExpect(status().isConflict());
    }

    @Test
    void aCustomerWithoutEMailIsStaffsToCallAndAStateWithoutANameIsTheirsToLookAt() throws Exception {
        String token = login();
        String noMail = postOrder(token);
        String odd = postOrder(token, WED, 11.0);
        orders.findById(UUID.fromString(noMail)).orElseThrow().getCustomer().setEmail("");
        ship(token, noMail, "1801213003485420122010");
        ship(token, odd, "1801213003485430121034");
        when(post.fetch("1801213003485420122010")).thenReturn(state("readyForPickUp", "Abholbereit", "2026-11-24T07:30:00Z"));
        when(post.fetch("1801213003485430121034")).thenReturn(said("customs", "Zollabfertigung", "2026-11-24T07:30:00Z", "Sendung in Zollabfertigung"));
        var changes = tracking.check(false);
        assertThat(changes).hasSize(2).allMatch(PostTrackingService.Change::attention);
        assertThat(changes).extracting(PostTrackingService.Change::after).containsExactlyInAnyOrder("At post office", "Zollabfertigung");
        assertThat(published(noMail, PICKUP) + published(odd, PICKUP) + published(odd, NUMBER)).isZero();
        mvc.perform(get("/api/shipments").header("Authorization", bearer(token)))
                .andExpect(jsonPath("$.sent[?(@.orderId == '" + noMail + "')].reason").value("pickup"))
                .andExpect(jsonPath("$.sent[?(@.orderId == '" + noMail + "')].mail").value(org.hamcrest.Matchers.contains((Object) null)))
                .andExpect(jsonPath("$.sent[?(@.orderId == '" + odd + "')].reason").value("unknown"))
                .andExpect(jsonPath("$.sent[?(@.orderId == '" + odd + "')].statusDetail").value("Sendung in Zollabfertigung"));
        // The carrier missing the customer is not staff's to solve: Post leaves it for pick-up within hours.
        when(post.fetch("1801213003485420122010")).thenReturn(state("notReachable", "Nicht persönlich übergeben", "2026-11-24T07:40:00Z"));
        assertThat(tracking.check(false)).singleElement().satisfies(change -> {
            assertThat(change.after()).isEqualTo("Not reached");
            assertThat(change.attention()).isFalse();
        });
    }

    @Test
    void aNumberIsCorrectedFromTheListOnlyForAParcelThatLeft() throws Exception {
        String token = login();
        String id = postOrder(token);
        var put = org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put("/api/shipments/" + id + "/tracking-number")
                .header("Authorization", bearer(token)).contentType(MediaType.APPLICATION_JSON);
        mvc.perform(put.content(json(Map.of("trackingNumber", "RR123456785AT")))).andExpect(status().isConflict());
        ship(token, id, "RR123456770AT");
        mvc.perform(put.content(json(Map.of("trackingNumber", " ")))).andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("POST_NUMBER_REQUIRED"));
        mvc.perform(put.content(json(Map.of("trackingNumber", "12&3")))).andExpect(status().isBadRequest());
        mvc.perform(put.content(json(Map.of("trackingNumber", " RR123456785AT ")))).andExpect(status().isNoContent());
        mvc.perform(get("/api/shipments").header("Authorization", bearer(token)))
                .andExpect(jsonPath("$.sent[0].trackingNumber").value("RR123456785AT"))
                .andExpect(jsonPath("$.sent[0].attention").value(false));
        assertThat(published(id, SHIPPED)).isEqualTo(1);
    }

    @Test
    void thePublicTrackPageSaysWhereTheParcelIs() throws Exception {
        String token = login();
        String id = postOrder(token);
        String code = orders.findById(UUID.fromString(id)).orElseThrow().getCode();
        ship(token, id, "1801213003485420122010");
        mvc.perform(withIp(get("/api/track/" + code))).andExpect(jsonPath("$.parcelState").doesNotExist());
        when(post.fetch(anyString())).thenReturn(state("inDelivery", "In Zustellung", "2026-11-24T07:00:00Z"));
        tracking.check(false);
        mvc.perform(withIp(get("/api/track/" + code))).andExpect(jsonPath("$.parcelState").value("outForDelivery"));
        when(post.fetch(anyString())).thenReturn(state("readyForPickUp", "Abholbereit", "2026-11-24T07:30:00Z"));
        tracking.check(false);
        mvc.perform(withIp(get("/api/track/" + code))).andExpect(jsonPath("$.parcelState").value("pickup"))
                .andExpect(jsonPath("$.parcelDelivery").doesNotExist());
        when(post.fetch(anyString())).thenReturn(said("delivered", "Zugestellt", "2026-11-24T07:50:00Z", "Sendung an Empfänger∗in übergeben"));
        tracking.check(false);
        mvc.perform(withIp(get("/api/track/" + code))).andExpect(jsonPath("$.parcelState").value("delivered"))
                // Collected after the pick-up e-mail.
                .andExpect(jsonPath("$.parcelDelivery").value("post_office"));
    }

    @Test
    void twoOrdersInOneParcelWriteOnceWhicheverIsCheckedFirst() throws Exception {
        String token = login();
        String first = postOrder(token);
        String second = postOrder(token, WED, 11.0);
        var a = orders.findById(UUID.fromString(first)).orElseThrow();
        var b = orders.findById(UUID.fromString(second)).orElseThrow();
        a.getCustomer().setEmail("one@example.com");
        b.getCustomer().setEmail("one@example.com");
        ship(token, first, "1801213003485420122010");
        ship(token, second, "1801213003485420122010");
        // The second order is asked about first (the least recently checked go first).
        a.setPostCheckedAt(Instant.parse("2026-11-24T07:00:00Z"));
        b.setPostCheckedAt(Instant.parse("2026-11-24T06:00:00Z"));
        when(post.fetch(anyString())).thenReturn(state("readyForPickUp", "Abholbereit", "2026-11-24T07:30:00Z"));
        var changes = tracking.check(false);
        // It wrote; the other found the e-mail written in the same round. Nobody is left red, the owner is not alarmed.
        assertThat(published(second, PICKUP)).isEqualTo(1);
        assertThat(published(first, PICKUP)).isZero();
        assertThat(orders.findById(UUID.fromString(first)).orElseThrow().getPostPickupMailedAt()).isNotNull();
        assertThat(changes).hasSize(2).noneMatch(PostTrackingService.Change::attention);
        tracking.check(false);
        assertThat(published(first, PICKUP) + published(second, PICKUP)).isEqualTo(1);
    }

    @Test
    void aParcelThatTurnsBackInsideTheSameStateIsStillNewsForTheOwner() throws Exception {
        String token = login();
        String id = postOrder(token);
        ship(token, id, "1801213003485420122010");
        when(post.fetch(anyString())).thenReturn(said("inDistribution", "In Verteilung", "2026-11-24T06:00:00Z", "Sendung im Logistikzentrum in Bearbeitung"));
        tracking.check(false);
        when(post.fetch(anyString())).thenReturn(said("inDistribution", "In Verteilung", "2026-11-24T07:00:00Z", "Sendung wird an Absender∗in zurückgesendet"));
        assertThat(tracking.check(false)).singleElement().satisfies(change -> {
            assertThat(change.after()).isEqualTo("Returned (On the way)");
            assertThat(change.attention()).isTrue();
        });
        // Told once.
        assertThat(tracking.check(false)).isEmpty();
    }

    // --- By hand (owner, 2026-12-19): a parcel without a tracking number is brought by the owner himself. ---

    private static final com.artwithgab.awg_tracking.service.OrderNotification.Kind BY_HAND =
            com.artwithgab.awg_tracking.service.OrderNotification.Kind.POST_BY_HAND;

    private org.springframework.test.web.servlet.ResultActions handOver(String token, String id, Map<String, Object> body) throws Exception {
        return mvc.perform(patch("/api/orders/" + id + "/handed-over").header("Authorization", bearer(token))
                .contentType(MediaType.APPLICATION_JSON).content(json(body)));
    }

    @Test
    void byHandSendsOnlyTheThankYouAndIsDeliveredAtOnce() throws Exception {
        String token = login();
        String id = postOrder(token);
        String code = orders.findById(UUID.fromString(id)).orElseThrow().getCode();
        handOver(token, id, Map.of("handedOver", true, "byHand", true)).andExpect(status().isNoContent());

        // Never "on its way with Austrian Post": only the thank-you.
        assertThat(published(id, SHIPPED)).isZero();
        assertThat(published(id, BY_HAND)).isEqualTo(1);
        assertThat(orders.findById(UUID.fromString(id)).orElseThrow().getPostDeliveryMailedAt()).isNotNull();
        mvc.perform(get("/api/shipments").header("Authorization", bearer(token)))
                .andExpect(jsonPath("$.sent.length()").value(0))
                .andExpect(jsonPath("$.delivered[0].code").value(code))
                .andExpect(jsonPath("$.delivered[0].delivery").value("by_hand"))
                .andExpect(jsonPath("$.delivered[0].status").value("By hand"))
                .andExpect(jsonPath("$.delivered[0].trackingNumber").doesNotExist())
                .andExpect(jsonPath("$.delivered[0].mail").value("delivery"))
                .andExpect(jsonPath("$.delivered[0].attention").value(false));
        mvc.perform(withIp(get("/api/track/" + code)))
                .andExpect(jsonPath("$.parcelState").value("delivered"))
                .andExpect(jsonPath("$.parcelDelivery").value("by_hand"));

        // post.at is never asked and no second e-mail comes from the hourly round.
        org.mockito.Mockito.clearInvocations(post);
        assertThat(tracking.check(true)).isEmpty();
        verify(post, never()).fetch(anyString());
        assertThat(published(id, BY_HAND)).isEqualTo(1);
        assertThat(published(id, com.artwithgab.awg_tracking.service.OrderNotification.Kind.POST_DELIVERED)).isZero();
    }

    @Test
    void byHandUndoAndRedoDoesNotThankTwice() throws Exception {
        String token = login();
        String id = postOrder(token);
        handOver(token, id, Map.of("handedOver", true, "byHand", true)).andExpect(status().isNoContent());
        handOver(token, id, Map.of("handedOver", false)).andExpect(status().isNoContent());
        mvc.perform(get("/api/shipments").header("Authorization", bearer(token)))
                .andExpect(jsonPath("$.delivered.length()").value(0));
        handOver(token, id, Map.of("handedOver", true, "byHand", true)).andExpect(status().isNoContent());
        assertThat(published(id, BY_HAND)).isEqualTo(1);
        // The redo still reaches the invoice, without a second e-mail.
        assertThat(published(id, com.artwithgab.awg_tracking.service.OrderNotification.Kind.POST_BY_HAND_AGAIN)).isEqualTo(1);
        assertThat(published(id, SHIPPED)).isZero();
    }

    @Test
    void aRedoThatCollectsMoneyConfirmsThePaymentInsteadOfThankingAgain() throws Exception {
        String token = login();
        String id = postOrder(token);
        handOver(token, id, Map.of("handedOver", true, "byHand", true)).andExpect(status().isNoContent());
        handOver(token, id, Map.of("handedOver", false)).andExpect(status().isNoContent());
        var order = orders.findById(UUID.fromString(id)).orElseThrow();
        order.setPaymentState(PaymentState.DEPOSIT);
        order.setAmountPaid(order.getTotal().subtract(java.math.BigDecimal.TEN));
        orders.save(order);
        handOver(token, id, Map.of("handedOver", true, "byHand", true, "collectMethod", "cash")).andExpect(status().isNoContent());
        assertThat(published(id, BY_HAND)).isEqualTo(1);
        assertThat(published(id, com.artwithgab.awg_tracking.service.OrderNotification.Kind.PAYMENT_CHANGED)).isEqualTo(1);
    }

    @Test
    void aStoredNumberIsNeverWipedByHandAndAByHandParcelTakesNoNumber() throws Exception {
        String token = login();
        String posted = postOrder(token);
        ship(token, posted, "1801213003485420122010");
        handOver(token, posted, Map.of("handedOver", false)).andExpect(status().isNoContent());
        handOver(token, posted, Map.of("handedOver", true, "byHand", true)).andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("POST_HAS_NUMBER"));
        assertThat(orders.findById(UUID.fromString(posted)).orElseThrow().getTrackingNumber()).isEqualTo("1801213003485420122010");

        String id = postOrder(token, WED, 11.0);
        handOver(token, id, Map.of("handedOver", true, "byHand", true)).andExpect(status().isNoContent());
        mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put("/api/shipments/" + id + "/tracking-number")
                        .header("Authorization", bearer(token)).contentType(MediaType.APPLICATION_JSON)
                        .content(json(Map.of("trackingNumber", "1801213003485430121034"))))
                .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("POST_BY_HAND"));
        handOver(token, id, Map.of("handedOver", true, "trackingNumber", "1801213003485430121034")).andExpect(status().isConflict());
        assertThat(orders.findById(UUID.fromString(id)).orElseThrow().isDeliveredByHand()).isTrue();
    }

    @Test
    void byHandNeedsNoAddressButRefusesANumber() throws Exception {
        String token = login();
        String id = postOrder(token);
        handOver(token, id, Map.of("handedOver", true, "byHand", true, "trackingNumber", "1801213003485420122010"))
                .andExpect(status().isBadRequest());
        handOver(token, id, Map.of("handedOver", false, "byHand", true)).andExpect(status().isBadRequest());
        // The owner knows where to go: a missing Post address does not stop it.
        var order = orders.findById(UUID.fromString(id)).orElseThrow();
        order.getDeliveryAddress().setLine1(" ");
        orders.save(order);
        handOver(token, id, Map.of("handedOver", true, "byHand", true)).andExpect(status().isNoContent());
        assertThat(published(id, BY_HAND)).isEqualTo(1);
    }

    @Test
    void byHandCollectsTheRestAtTheDoor() throws Exception {
        String token = login();
        String id = postOrder(token);
        var order = orders.findById(UUID.fromString(id)).orElseThrow();
        order.setPaymentState(PaymentState.DEPOSIT);
        order.setAmountPaid(order.getTotal().divide(java.math.BigDecimal.valueOf(2), 2, java.math.RoundingMode.HALF_UP));
        orders.save(order);
        handOver(token, id, Map.of("handedOver", true, "byHand", true)).andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("POST_BALANCE_DUE"));
        assertThat(published(id, BY_HAND)).isZero();
        handOver(token, id, Map.of("handedOver", true, "byHand", true, "collectMethod", "cash")).andExpect(status().isNoContent());
        var paid = orders.findById(UUID.fromString(id)).orElseThrow();
        assertThat(paid.getPaymentState()).isEqualTo(PaymentState.PAID);
        // One e-mail: the thank-you, which also confirms the payment.
        assertThat(published(id, BY_HAND)).isEqualTo(1);
        assertThat(published(id, SHIPPED)).isZero();
        assertThat(published(id, com.artwithgab.awg_tracking.service.OrderNotification.Kind.PAYMENT_CHANGED)).isZero();
    }

    @Test
    void aParcelNeverGoesToPostWithoutItsNumber() throws Exception {
        String token = login();
        String id = postOrder(token);
        // Owner, 2026-12-19: no number, no Post. The parcel stays to ship and nobody is written to.
        handOver(token, id, Map.of("handedOver", true)).andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("POST_NUMBER_REQUIRED")).andExpect(jsonPath("$.field").value("trackingNumber"));
        handOver(token, id, Map.of("handedOver", true, "trackingNumber", "  ")).andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("POST_NUMBER_REQUIRED"));
        handOver(token, id, Map.of("handedOver", true, "collectMethod", "cash")).andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("POST_NUMBER_REQUIRED"));
        var order = orders.findById(UUID.fromString(id)).orElseThrow();
        assertThat(order.isPostShipped()).isFalse();
        assertThat(published(id, SHIPPED)).isZero();
        String body = body(token, "/api/shipments");
        assertThat(rowOf(body, "toShipRows", id)).isNotNull();
        assertThat(rowOf(body, "sent", id)).isNull();

        // With the number it leaves; handing it over again keeps that number.
        ship(token, id, "1801213003485420122010");
        handOver(token, id, Map.of("handedOver", true)).andExpect(status().isNoContent());
        assertThat(orders.findById(UUID.fromString(id)).orElseThrow().getTrackingNumber()).isEqualTo("1801213003485420122010");
        assertThat(published(id, SHIPPED)).isEqualTo(1);
        // A parcel that left is never "to ship" again.
        assertThat(rowOf(body(token, "/api/shipments"), "toShipRows", id)).isNull();
        mvc.perform(withIp(post("/api/shipments/" + id + "/by-hand"))).andExpect(status().isUnauthorized());
    }

    /** Runs Flyway's V30 on the H2 test database (the file is plain SQL both databases run). */
    private void runV30() throws Exception {
        orders.flush();
        String sql = new String(getClass().getResourceAsStream("/db/migration/V30__close_post_parcels_without_number.sql").readAllBytes(),
                java.nio.charset.StandardCharsets.UTF_8);
        jdbc.execute(sql.lines().filter(line -> !line.strip().startsWith("--")).collect(java.util.stream.Collectors.joining("\n")).replaceAll(";\\s*$", ""));
        entityManager.clear();
    }

    /** A parcel handed to Post without a number, as the app allowed before 2026-12-19. */
    private String leftWithoutNumber(String token, String date, double start) throws Exception {
        String id = postOrder(token, date, start);
        var order = orders.findById(UUID.fromString(id)).orElseThrow();
        order.getOrderItems().forEach(i -> i.setHandedOver(true));
        order.setHandedOver(true);
        order.setHandedOverAt(Instant.parse("2026-11-20T09:00:00Z"));
        return id;
    }

    @Test
    void v30ClosesParcelsThatLeftWithoutNumberAsDeliveredAndSilently() throws Exception {
        jdbc.update("update inventory set quantity = 50");
        String token = login();
        String legacy = leftWithoutNumber(token, WED, 10.0);
        // Not closed: a parcel with its number, one still at home, one delivered by hand, one coming back, a cancelled one.
        String numbered = postOrder(token, WED, 11.0);
        ship(token, numbered, "1801213003485420122010");
        String atHome = postOrder(token, WED, 12.0);
        String byHand = postOrder(token, THU, 10.0);
        handOver(token, byHand, Map.of("handedOver", true, "byHand", true)).andExpect(status().isNoContent());
        String back = leftWithoutNumber(token, THU, 11.0);
        orders.findById(UUID.fromString(back)).orElseThrow().setPostOffCourse(true);
        String cancelled = leftWithoutNumber(token, THU, 12.0);
        orders.findById(UUID.fromString(cancelled)).orElseThrow().setStatus("CANCELLED");

        runV30();
        var closed = orders.findById(UUID.fromString(legacy)).orElseThrow();
        assertThat(closed.isPostClosed()).isTrue();
        assertThat(closed.getPostDeliveredAt()).isEqualTo(Instant.parse("2026-11-20T09:00:00Z"));
        assertThat(closed.getPostDeliveryMailedAt()).isNotNull();
        assertThat(orders.findById(UUID.fromString(numbered)).orElseThrow().getPostStatusKey()).isNull();
        assertThat(orders.findById(UUID.fromString(atHome)).orElseThrow().getPostStatusKey()).isNull();
        assertThat(orders.findById(UUID.fromString(byHand)).orElseThrow().isDeliveredByHand()).isTrue();
        assertThat(orders.findById(UUID.fromString(back)).orElseThrow().getPostDeliveredAt()).isNull();
        assertThat(orders.findById(UUID.fromString(cancelled)).orElseThrow().getPostDeliveredAt()).isNull();

        // Idempotent: a second run changes nothing.
        Instant mailed = closed.getPostDeliveryMailedAt();
        runV30();
        assertThat(orders.findById(UUID.fromString(legacy)).orElseThrow().getPostDeliveryMailedAt()).isEqualTo(mailed);

        // Delivered with a neutral "Delivered": never "by hand", nothing to act on, nothing to explain.
        String body = body(token, "/api/shipments");
        assertThat(rowOf(body, "toShipRows", legacy)).isNull();
        assertThat(rowOf(body, "sent", legacy)).isNull();
        assertThat(rowOf(body, "delivered", legacy)).containsEntry("statusKey", "closed").containsEntry("status", "Delivered")
                .containsEntry("delivery", "other").containsEntry("deliveredAt", "2026-11-20T09:00:00Z")
                .containsEntry("attention", false).containsEntry("reason", null)
                .containsEntry("mail", null).containsEntry("noMailReason", null).containsEntry("trackingNumber", null);
        String bundle = body(token, "/api/orders/" + legacy + "/bundle");
        assertThat(com.jayway.jsonpath.JsonPath.<String>read(bundle, "$.parcel.stage")).isEqualTo("delivered");
        assertThat(com.jayway.jsonpath.JsonPath.<Object>read(bundle, "$.parcel.toShip")).isNull();

        // Never picked up again: post.at is not asked, the customer and the owner hear nothing.
        org.mockito.Mockito.clearInvocations(post, notifications);
        when(post.fetch(anyString())).thenReturn(new PostTrackingClient.Lookup(true, null));
        tracking.check(true);
        // Only the parcel with a number is asked about.
        verify(post).fetch("1801213003485420122010");
        verify(post, org.mockito.Mockito.times(1)).fetch(anyString());
        verify(notifications, never()).sendShipmentUpdate(org.mockito.ArgumentMatchers.anyList(), org.mockito.ArgumentMatchers.anyInt(),
                anyString(), org.mockito.ArgumentMatchers.any());
        assertThat(published(legacy, ARRIVED) + published(legacy, BY_HAND) + published(legacy, SHIPPED) + published(legacy, NUMBER)).isZero();

        // Nor by staff: no thank-you by hand, no number that would start following it.
        mvc.perform(post("/api/shipments/" + legacy + "/by-hand").header("Authorization", bearer(token)))
                .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("POST_DELIVERED"));
        mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put("/api/shipments/" + legacy + "/tracking-number")
                        .header("Authorization", bearer(token)).contentType(MediaType.APPLICATION_JSON)
                        .content(json(Map.of("trackingNumber", "1801213003485430121034"))))
                .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("POST_DELIVERED"));
        assertThat(published(legacy, BY_HAND)).isZero();
        assertThat(orders.findById(UUID.fromString(legacy)).orElseThrow().isPostClosed()).isTrue();

        // The customer's Track page reads it as delivered.
        mvc.perform(withIp(get("/api/track/" + closed.getCode())).header("X-Form-Token", closed.getFormToken()))
                .andExpect(jsonPath("$.parcelState").value("delivered"))
                .andExpect(jsonPath("$.parcelDelivery").value("other"));
    }

    /** A paid, painted order with one Post ornament and one Market ornament. */
    private String mixedOrder(String token, String date, double start) throws Exception {
        var postItem = customItem(false, date, start, start + 1, "post", null, null);
        postItem.put("address", LINZ);
        String id = saleOk(token, postItem, customItem(false, date, start + 1, start + 2, "market", dayId(token, SAT), 14.0));
        var order = orders.findById(UUID.fromString(id)).orElseThrow();
        order.getOrderItems().forEach(i -> i.setProductionStatus(ProductionStatus.FINISHED));
        order.setPaymentState(PaymentState.PAID);
        order.setAmountPaid(order.getTotal());
        order.getCustomer().setEmail("c" + id.substring(0, 8) + "@example.com");
        return id;
    }

    private String itemOf(String orderId, com.artwithgab.awg_tracking.enums.DeliveryKind kind) {
        return orders.findById(UUID.fromString(orderId)).orElseThrow().getOrderItems().stream()
                .filter(i -> i.getDeliveryKind() == kind).findFirst().orElseThrow().getId().toString();
    }

    @Test
    void undoingOnlyTheMarketOrnamentNeverWipesTheNumberOfAParcelStillWithPost() throws Exception {
        String token = login();
        String id = mixedOrder(token, WED, 10.0);
        ship(token, id, "1801213003485420111800");
        String market = itemOf(id, com.artwithgab.awg_tracking.enums.DeliveryKind.MARKET);

        // A blank number beside a Market undo would leave the parcel with Post and nothing to follow at post.at.
        handOver(token, id, Map.of("handedOver", false, "itemIds", java.util.List.of(market), "trackingNumber", ""))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("POST_NUMBER_REQUIRED"));
        var order = orders.findById(UUID.fromString(id)).orElseThrow();
        assertThat(order.getTrackingNumber()).isEqualTo("1801213003485420111800");
        assertThat(order.isPostShipped()).isTrue();

        // Without a number field the Market undo goes through and the parcel keeps its number.
        handOver(token, id, Map.of("handedOver", false, "itemIds", java.util.List.of(market))).andExpect(status().isNoContent());
        order = orders.findById(UUID.fromString(id)).orElseThrow();
        assertThat(order.getTrackingNumber()).isEqualTo("1801213003485420111800");
        assertThat(order.isPostShipped()).isTrue();

        // Undoing the Post parcel itself may still clear its number.
        String parcel = itemOf(id, com.artwithgab.awg_tracking.enums.DeliveryKind.POST);
        handOver(token, id, Map.of("handedOver", false, "itemIds", java.util.List.of(parcel), "trackingNumber", ""))
                .andExpect(status().isNoContent());
        assertThat(orders.findById(UUID.fromString(id)).orElseThrow().getTrackingNumber()).isNull();
    }

    @Test
    void v30LeavesMarketOrnamentsAloneAndClosesOnlyTheParcelThatLeftWithoutNumber() throws Exception {
        jdbc.update("update inventory set quantity = 50");
        String token = login();
        // Market only, handed over: no Post parcel at all.
        String marketOnly = saleOk(token, customItem(false, TUE, 10.0, 11.0, "market", dayId(token, SAT), 14.0));
        var m = orders.findById(UUID.fromString(marketOnly)).orElseThrow();
        m.getOrderItems().forEach(i -> { i.setProductionStatus(ProductionStatus.FINISHED); i.setHandedOver(true); });
        m.setHandedOver(true);
        m.setHandedOverAt(Instant.parse("2026-11-20T09:00:00Z"));
        // Mixed, Market handed over and the Post parcel still at home.
        String atHome = mixedOrder(token, WED, 10.0);
        orders.findById(UUID.fromString(atHome)).orElseThrow().getOrderItems().stream()
                .filter(i -> i.getDeliveryKind() == com.artwithgab.awg_tracking.enums.DeliveryKind.MARKET).forEach(i -> i.setHandedOver(true));
        // Mixed, the Post parcel handed over without a number and the Market ornament not yet: that parcel left.
        String parcelLeft = mixedOrder(token, THU, 10.0);
        orders.findById(UUID.fromString(parcelLeft)).orElseThrow().getOrderItems().stream()
                .filter(i -> i.getDeliveryKind() == com.artwithgab.awg_tracking.enums.DeliveryKind.POST).forEach(i -> i.setHandedOver(true));

        runV30();
        var market = orders.findById(UUID.fromString(marketOnly)).orElseThrow();
        assertThat(market.getPostDeliveredAt()).isNull();
        assertThat(market.getPostStatusKey()).isNull();
        var home = orders.findById(UUID.fromString(atHome)).orElseThrow();
        assertThat(home.getPostDeliveredAt()).isNull();
        assertThat(home.getPostStatusKey()).isNull();
        var left = orders.findById(UUID.fromString(parcelLeft)).orElseThrow();
        assertThat(left.isPostClosed()).isTrue();
        assertThat(left.getOrderItems().stream().filter(i -> i.getDeliveryKind() == com.artwithgab.awg_tracking.enums.DeliveryKind.MARKET)
                .noneMatch(i -> i.isHandedOver())).isTrue();
    }

    @Test
    void v30ClosesALegacyParcelWithoutEmailOrHandOverTimeSilentlyAndSkipsAnonymized() throws Exception {
        jdbc.update("update inventory set quantity = 50");
        String token = login();
        // A stall sale with no e-mail on file and no hand-over time: delivered at noon of its latest Post day.
        String noMail = leftWithoutNumber(token, WED, 10.0);
        var order = orders.findById(UUID.fromString(noMail)).orElseThrow();
        order.getCustomer().setEmail("");
        order.setHandedOverAt(null);
        LocalDate postDay = order.getOrderItems().stream().map(i -> i.getHandoffDate()).filter(java.util.Objects::nonNull)
                .max(LocalDate::compareTo).orElseThrow();
        String anonymized = leftWithoutNumber(token, WED, 11.0);
        orders.findById(UUID.fromString(anonymized)).orElseThrow().setAnonymizedAt(clock.instant());

        runV30();
        var closed = orders.findById(UUID.fromString(noMail)).orElseThrow();
        assertThat(closed.isPostClosed()).isTrue();
        Instant noon = postDay.atStartOfDay(java.time.ZoneId.systemDefault()).toInstant().plus(java.time.Duration.ofHours(12));
        assertThat(closed.getPostDeliveredAt()).isEqualTo(noon);
        assertThat(orders.findById(UUID.fromString(anonymized)).orElseThrow().getPostDeliveredAt()).isNull();

        // Closed silently: no "No e-mail" problem on a parcel nobody will write about.
        String body = body(token, "/api/shipments");
        assertThat(rowOf(body, "delivered", noMail)).containsEntry("status", "Delivered").containsEntry("noMailReason", null)
                .containsEntry("attention", false).containsEntry("reason", null);
    }

    @Test
    void aParcelTakenBackHomeDropsItsNumberAndCanThenBeDeliveredByHand() throws Exception {
        String token = login();
        String id = postOrder(token);
        ship(token, id, "1801213003485420111800");
        // Undo as the iPad sends it: the whole parcel back home, with a blank number.
        handOver(token, id, Map.of("handedOver", false, "trackingNumber", "")).andExpect(status().isNoContent());
        var order = orders.findById(UUID.fromString(id)).orElseThrow();
        assertThat(order.getTrackingNumber()).isNull();
        assertThat(rowOf(body(token, "/api/shipments"), "toShipRows", id)).isNotNull();
        mvc.perform(withIp(get("/api/track/" + order.getCode())).header("X-Form-Token", order.getFormToken()))
                .andExpect(jsonPath("$.trackingUrl").doesNotExist());
        handOver(token, id, Map.of("handedOver", true, "byHand", true)).andExpect(status().isNoContent());
        assertThat(rowOf(body(token, "/api/shipments"), "delivered", id)).containsEntry("delivery", "by_hand");
    }

    @Test
    void byHandIsRefusedForAParcelWithANumberOrNotSent() throws Exception {
        String token = login();
        String waiting = postOrder(token);
        mvc.perform(post("/api/shipments/" + waiting + "/by-hand").header("Authorization", bearer(token))).andExpect(status().isConflict());
        String id = postOrder(token, WED, 11.0);
        ship(token, id, "1801213003485420122010");
        mvc.perform(post("/api/shipments/" + id + "/by-hand").header("Authorization", bearer(token)))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("POST_HAS_NUMBER"));
        assertThat(published(id, BY_HAND)).isZero();
    }

    @Test
    void byHandWithoutEmailSendsNothing() throws Exception {
        String token = login();
        String id = postOrder(token);
        orders.findById(UUID.fromString(id)).orElseThrow().getCustomer().setEmail("");
        handOver(token, id, Map.of("handedOver", true, "byHand", true)).andExpect(status().isNoContent());
        // The event still goes (invoice); no e-mail can, so none is recorded as sent.
        assertThat(published(id, BY_HAND)).isEqualTo(1);
        assertThat(orders.findById(UUID.fromString(id)).orElseThrow().getPostDeliveryMailedAt()).isNull();
        mvc.perform(get("/api/shipments").header("Authorization", bearer(token)))
                .andExpect(jsonPath("$.delivered[0].delivery").value("by_hand"))
                .andExpect(jsonPath("$.delivered[0].mail").doesNotExist());
    }

    private static final String THU = "2026-11-26";

    // ─── Deliveries redesign (owner, 2026-12-19): To ship rows, richer parcel rows, the order page's parcel ───

    private String body(String token, String url) throws Exception {
        return mvc.perform(get(url).header("Authorization", bearer(token))).andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString();
    }

    /** The one row of this order in a list of the body, or null when it is not there. */
    private static Map<String, Object> rowOf(String body, String list, String orderId) {
        java.util.List<Map<String, Object>> found = com.jayway.jsonpath.JsonPath.read(body, "$." + list + "[?(@.orderId == '" + orderId + "')]");
        assertThat(found).hasSizeLessThanOrEqualTo(1);
        return found.isEmpty() ? null : found.getFirst();
    }

    @Test
    void toShipRowsCarryWhatStaffNeedBeforeTheParcelLeaves() throws Exception {
        jdbc.update("update inventory set quantity = 50");
        String token = login();
        String ready = postOrder(token);
        var order = orders.findById(UUID.fromString(ready)).orElseThrow();
        order.getCustomer().setPhone(" +43 660 7654321 ");
        var item = order.getOrderItems().getFirst();
        item.setPetName(" Lola ");
        UUID photo = UUID.randomUUID();
        item.getPhotos().add(new com.artwithgab.awg_tracking.model.PhotoRef(photo, "lola.jpg"));

        // Still to paint, without photos or back name, without a street, half paid.
        var waitingItem = customItem(true, TUE, 10.0, 11.25, "post", null, null);
        waitingItem.put("address", LINZ);
        String waiting = saleOk(token, waitingItem);
        var unpainted = orders.findById(UUID.fromString(waiting)).orElseThrow();
        unpainted.getDeliveryAddress().setLine1(" ");
        unpainted.setPaymentState(PaymentState.DEPOSIT);
        unpainted.setAmountPaid(unpainted.getTotal().subtract(java.math.BigDecimal.TEN));

        // Its Post day passed: late, and listed first.
        String late = postOrder(token, WED, 11.0);
        orders.findById(UUID.fromString(late)).orElseThrow().getOrderItems().forEach(i -> i.setHandoffDate(LocalDate.parse("2026-11-20")));

        // Never listed: cancelled, anonymized, an unconfirmed web checkout, a parcel that left with a number.
        String cancelled = postOrder(token, TUE, 11.5);
        orders.findById(UUID.fromString(cancelled)).orElseThrow().setStatus("CANCELLED");
        String anonymized = postOrder(token, THU, 10.0);
        orders.findById(UUID.fromString(anonymized)).orElseThrow().setAnonymizedAt(clock.instant());
        String checkout = postOrder(token, THU, 11.0);
        var web = orders.findById(UUID.fromString(checkout)).orElseThrow();
        web.setSource(com.artwithgab.awg_tracking.enums.OrderSource.WEB);
        web.setCheckoutStatus(com.artwithgab.awg_tracking.enums.CheckoutStatus.PENDING);
        String shipped = postOrder(token, THU, 12.0);
        ship(token, shipped, "1801213003485420122010");
        orders.flush();

        String body = body(token, "/api/shipments");
        java.util.List<String> listed = com.jayway.jsonpath.JsonPath.read(body, "$.toShipRows[*].orderId");
        assertThat(listed).hasSize(3).first().isEqualTo(late);
        assertThat(listed).containsExactlyInAnyOrder(late, ready, waiting);

        var row = rowOf(body, "toShipRows", ready);
        var saved = orders.findById(UUID.fromString(ready)).orElseThrow();
        assertThat(row).containsEntry("ready", true).containsEntry("late", false)
                .containsEntry("addressMissing", false).containsEntry("address", "Hauptplatz 1 · 4020 Linz").containsEntry("city", "4020 Linz")
                .containsEntry("phone", "+43 660 7654321").containsEntry("petNames", java.util.List.of("Lola"))
                .containsEntry("photoUrl", "/api/photos/" + photo)
                .containsEntry("itemIds", java.util.List.of(item.getId().toString())).containsEntry("ornaments", 1)
                .containsEntry("postDay", saved.getOrderItems().getFirst().getHandoffDate().toString())
                .containsEntry("arrivalFrom", saved.getOrderItems().getFirst().getArrivalFrom().toString())
                .containsEntry("arrivalTo", saved.getOrderItems().getFirst().getArrivalTo().toString())
                .containsEntry("createdAt", saved.getCreatedAt().toString())
                .containsEntry("waitingForPhotos", false).containsEntry("waitingForName", false)
                .containsEntry("paymentPending", false).containsEntry("due", null)
                .doesNotContainKeys("sentWithoutNumber", "sentOn");
        assertThat(rowOf(body, "toShipRows", late)).containsEntry("late", true).containsEntry("postDay", "2026-11-20");
        assertThat(rowOf(body, "toShipRows", waiting)).containsEntry("ready", false)
                .containsEntry("waitingForPhotos", true).containsEntry("waitingForName", true)
                .containsEntry("addressMissing", true).containsEntry("due", 10.0);

        // An online payment requested and not made: not to be handed to Post yet.
        unpainted.setOnlinePaymentMode(com.artwithgab.awg_tracking.enums.OnlinePaymentMode.FULL);
        orders.flush();
        assertThat(rowOf(body(token, "/api/shipments"), "toShipRows", waiting)).containsEntry("paymentPending", true);
    }

    @Test
    void parcelRowsCarryArrivalPaymentPetsAndTheCustomerEmails() throws Exception {
        String token = login();
        String id = postOrder(token);
        var order = orders.findById(UUID.fromString(id)).orElseThrow();
        order.getOrderItems().getFirst().setPetName("Milo");
        ship(token, id, "1801213003485420122010");
        String silent = postOrder(token, WED, 11.0);
        orders.findById(UUID.fromString(silent)).orElseThrow().getCustomer().setEmail(" ");
        ship(token, silent, "1801213003485430121034");

        String body = body(token, "/api/shipments");
        var saved = orders.findById(UUID.fromString(id)).orElseThrow();
        assertThat(rowOf(body, "sent", id)).containsEntry("numberTold", true).containsEntry("pickupMailedAt", null)
                .containsEntry("noMailReason", null).containsEntry("due", null).containsEntry("photoUrl", null)
                .containsEntry("petNames", java.util.List.of("Milo"))
                .containsEntry("arrivalFrom", saved.getOrderItems().getFirst().getArrivalFrom().toString())
                .containsEntry("arrivalTo", saved.getOrderItems().getFirst().getArrivalTo().toString())
                .containsEntry("createdAt", saved.getCreatedAt().toString());
        assertThat(rowOf(body, "sent", silent)).containsEntry("numberTold", false).containsEntry("noMailReason", "noEmail");

        when(post.fetch("1801213003485420122010")).thenReturn(state("readyForPickUp", "Abholbereit", "2026-11-24T07:00:00Z"));
        tracking.check(false);
        assertThat(rowOf(body(token, "/api/shipments"), "sent", id)).containsEntry("pickupMailedAt", clock.instant().toString());

        // A payment corrected after the parcel left: the balance shows.
        saved.setPaymentState(PaymentState.DEPOSIT);
        saved.setAmountPaid(saved.getTotal().subtract(java.math.BigDecimal.valueOf(20)));
        // post.at says delivered without a time of its own: no thank-you, and the list says why.
        when(post.fetch("1801213003485420122010")).thenReturn(new PostTrackingClient.Lookup(true,
                new PostTrackingClient.Status("delivered", "Zugestellt", "PLZ 1210", null)));
        tracking.check(false);
        assertThat(rowOf(body(token, "/api/shipments"), "delivered", id)).containsEntry("due", 20.0)
                .containsEntry("mail", "pickup").containsEntry("noMailReason", "undated");
    }

    @Test
    void theOrderBundleCarriesTheParcelForTheOrderPage() throws Exception {
        jdbc.update("update inventory set quantity = 50");
        String token = login();
        String id = postOrder(token);
        assertThat(com.jayway.jsonpath.JsonPath.<Map<String, Object>>read(body(token, "/api/orders/" + id + "/bundle"), "$.parcel"))
                .containsEntry("stage", "toShip").containsEntry("shipped", null);
        assertThat(com.jayway.jsonpath.JsonPath.<Boolean>read(body(token, "/api/orders/" + id + "/bundle"), "$.parcel.toShip.ready")).isTrue();

        ship(token, id, "1801213003485420122010");
        String bundle = body(token, "/api/orders/" + id + "/bundle");
        assertThat(com.jayway.jsonpath.JsonPath.<Map<String, Object>>read(bundle, "$.parcel"))
                .containsEntry("stage", "inProgress").containsEntry("toShip", null);
        assertThat(com.jayway.jsonpath.JsonPath.<String>read(bundle, "$.parcel.shipped.trackingUrl"))
                .isEqualTo("https://www.post.at/s/sendungsdetails?snr=1801213003485420122010");

        when(post.fetch("1801213003485420122010")).thenReturn(state("delivered", "Zugestellt", "2026-11-24T07:30:00Z"));
        tracking.check(false);
        bundle = body(token, "/api/orders/" + id + "/bundle");
        assertThat(com.jayway.jsonpath.JsonPath.<String>read(bundle, "$.parcel.stage")).isEqualTo("delivered");
        assertThat(com.jayway.jsonpath.JsonPath.<String>read(bundle, "$.parcel.shipped.deliveredAt")).isEqualTo("2026-11-24T07:30:00Z");

        String byHand = postOrder(token, WED, 11.0);
        handOver(token, byHand, Map.of("handedOver", true, "byHand", true)).andExpect(status().isNoContent());
        bundle = body(token, "/api/orders/" + byHand + "/bundle");
        assertThat(com.jayway.jsonpath.JsonPath.<String>read(bundle, "$.parcel.stage")).isEqualTo("delivered");
        assertThat(com.jayway.jsonpath.JsonPath.<String>read(bundle, "$.parcel.shipped.delivery")).isEqualTo("by_hand");

        // No Post ornament, or cancelled: no parcel.
        String market = saleOk(token, customItem(false, TUE, 10.0, 11.0, "market", dayId(token, SAT), 14.0));
        assertThat(com.jayway.jsonpath.JsonPath.<Object>read(body(token, "/api/orders/" + market + "/bundle"), "$.parcel")).isNull();
        String cancelled = postOrder(token, TUE, 11.0);
        orders.findById(UUID.fromString(cancelled)).orElseThrow().setStatus("CANCELLED");
        orders.flush();
        assertThat(com.jayway.jsonpath.JsonPath.<Object>read(body(token, "/api/orders/" + cancelled + "/bundle"), "$.parcel")).isNull();
    }

    @Test
    void aDeliveredParcelSaysWhyItsThankYouHasNotGoneOut() throws Exception {
        String token = login();
        String soon = postOrder(token);
        String old = postOrder(token, WED, 11.0);
        ship(token, soon, "1801213003485420122010");
        ship(token, old, "1801213003485430121034");
        // Now is 09:00 in Vienna. Handed over in person two hours ago: the thank-you waits its three hours.
        when(post.fetch("1801213003485420122010")).thenReturn(said("delivered", "Zugestellt", "2026-11-24T06:00:00Z", "Sendung an Empfänger∗in übergeben"));
        // Learnt a week late (a number typed from an old receipt): nobody is asked any more.
        when(post.fetch("1801213003485430121034")).thenReturn(said("delivered", "Zugestellt", "2026-11-17T10:00:00Z", "Sendung an Empfänger∗in übergeben"));
        tracking.check(false);
        String body = body(token, "/api/shipments");
        assertThat(rowOf(body, "delivered", soon)).containsEntry("noMailReason", "later").containsEntry("mail", null);
        assertThat(rowOf(body, "delivered", old)).containsEntry("noMailReason", "tooOld").containsEntry("mail", null);
    }

    @Test
    void theOrderPageParcelFollowsEveryWayAParcelCanGo() throws Exception {
        String token = login();
        // (A parcel that left without a number is closed by V30: see v30ClosesParcelsThatLeftWithoutNumberAsDeliveredAndSilently.)
        String bundle;
        // Coming back to the sender: Post "delivered" it, but for the order page it is still in progress (a problem).
        String back = postOrder(token, WED, 11.0);
        ship(token, back, "1801213003485430121034");
        when(post.fetch("1801213003485430121034")).thenReturn(said("returnToSender", "Retour", "2026-11-23T09:00:00Z", "Sendung wird an Absender∗in zurückgesendet"));
        tracking.check(false);
        when(post.fetch("1801213003485430121034")).thenReturn(said("delivered", "Zugestellt", "2026-11-24T07:50:00Z", "Sendung wurde zugestellt"));
        tracking.check(false);
        bundle = body(token, "/api/orders/" + back + "/bundle");
        assertThat(com.jayway.jsonpath.JsonPath.<String>read(bundle, "$.parcel.stage")).isEqualTo("inProgress");
        assertThat(com.jayway.jsonpath.JsonPath.<String>read(bundle, "$.parcel.shipped.reason")).isEqualTo("returned");
        assertThat(com.jayway.jsonpath.JsonPath.<Object>read(bundle, "$.parcel.shipped.deliveredAt")).isNull();

        // An unconfirmed web checkout has no parcel yet.
        String web = postOrder(token, WED, 12.0);
        var checkout = orders.findById(UUID.fromString(web)).orElseThrow();
        checkout.setSource(com.artwithgab.awg_tracking.enums.OrderSource.WEB);
        checkout.setCheckoutStatus(com.artwithgab.awg_tracking.enums.CheckoutStatus.PENDING);
        orders.flush();
        assertThat(com.jayway.jsonpath.JsonPath.<Object>read(body(token, "/api/orders/" + web + "/bundle"), "$.parcel")).isNull();
    }

    @Test
    void anOnlinePaymentToCheckKeepsTheParcelFromBeingChosen() throws Exception {
        String token = login();
        String id = postOrder(token);
        orders.findById(UUID.fromString(id)).orElseThrow().setOnlinePaymentReview(true);
        orders.flush();
        assertThat(rowOf(body(token, "/api/shipments"), "toShipRows", id)).containsEntry("paymentPending", true).containsEntry("ready", true);
    }
}
