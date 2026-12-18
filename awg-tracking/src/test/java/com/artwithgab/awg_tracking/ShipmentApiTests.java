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
class ShipmentApiTests extends ApiTestSupport {
    private static final Map<String, String> LINZ = Map.of("line1", "Hauptplatz 1", "postalCode", "4020", "city", "Linz");

    @MockitoBean PostTrackingClient post;
    @Autowired OrderRepository orders;
    @Autowired PostTrackingService tracking;
    @Autowired Clock clock;
    @Autowired org.springframework.jdbc.core.JdbcTemplate jdbc;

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
                .andExpect(jsonPath("$.sent[0].status").value("At the post office"))
                .andExpect(jsonPath("$.sent[0].statusPlace").value("PLZ 1210"))
                .andExpect(jsonPath("$.sent[0].attention").value(true));

        // Same state again: stored, but nothing to tell the owner.
        assertThat(tracking.check(false)).isEmpty();

        when(post.fetch("1801213003485420122010")).thenReturn(state("delivered", "Zugestellt", "2026-11-24T08:30:00Z"));
        var changes = tracking.check(false);
        assertThat(changes).singleElement().satisfies(change -> {
            assertThat(change.after()).isEqualTo("Delivered");
            assertThat(change.before()).isEqualTo("At the post office");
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
    void aNewTrackingNumberForgetsTheOldStateAndAMissingNumberNeedsAttention() throws Exception {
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

        ship(token, id, " ");
        mvc.perform(get("/api/shipments").header("Authorization", bearer(token)))
                .andExpect(jsonPath("$.sent[0].trackingNumber").doesNotExist())
                .andExpect(jsonPath("$.sent[0].attention").value(true));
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
}
