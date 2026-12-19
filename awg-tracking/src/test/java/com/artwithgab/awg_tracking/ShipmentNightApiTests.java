package com.artwithgab.awg_tracking;

import com.artwithgab.awg_tracking.enums.PaymentState;
import com.artwithgab.awg_tracking.enums.ProductionStatus;
import com.artwithgab.awg_tracking.repository.OrderRepository;
import com.artwithgab.awg_tracking.service.OrderNotification;
import com.artwithgab.awg_tracking.service.PostTrackingService;
import com.artwithgab.awg_tracking.support.PostTrackingClient;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.MediaType;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.context.event.ApplicationEvents;
import org.springframework.test.context.event.RecordApplicationEvents;

import java.time.Instant;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** It is 21:30 in Vienna: the state of a parcel is stored at any hour, but nobody is asked how they like it at night. */
@RecordApplicationEvents
@TestPropertySource(properties = {
        // Own database: another clock and a mocked bean start another Spring context (see AGENTS.md, Pruebas).
        "spring.datasource.url=jdbc:h2:mem:awg-shipments-night;MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE;DEFAULT_NULL_ORDERING=HIGH;DB_CLOSE_DELAY=-1",
        "awg.post-tracking.pause-ms=0",
        "awg.test.clock=2026-11-24T20:30:00Z"
})
class ShipmentNightApiTests extends ApiTestSupport {
    @MockitoBean PostTrackingClient post;
    @Autowired OrderRepository orders;
    @Autowired PostTrackingService tracking;
    @Autowired ApplicationEvents events;

    @Test
    void theMailAfterDeliveryWaitsForTheMorningButThePickUpNoticeDoesNot() throws Exception {
        String token = login();
        String delivered = parcel(token, 10.0, "1801213003485420122010");
        String waiting = parcel(token, 11.0, "1801213003485430121034");
        when(post.fetch("1801213003485420122010")).thenReturn(new PostTrackingClient.Lookup(true,
                new PostTrackingClient.Status("delivered", "Zugestellt", "PLZ 4020", Instant.parse("2026-11-24T19:50:00Z"), "Sendung im Briefkasten hinterlegt")));
        when(post.fetch("1801213003485430121034")).thenReturn(new PostTrackingClient.Lookup(true,
                new PostTrackingClient.Status("readyForPickUp", "Abholbereit", "PLZ 4020", Instant.parse("2026-11-24T19:55:00Z"), null)));
        tracking.check(false);
        var order = orders.findById(UUID.fromString(delivered)).orElseThrow();
        assertThat(order.getPostDeliveredAt()).isEqualTo(Instant.parse("2026-11-24T19:50:00Z"));
        assertThat(order.getPostDeliveryMailedAt()).isNull();
        assertThat(published(delivered, OrderNotification.Kind.POST_DELIVERED)).isZero();
        // A parcel to collect is worth knowing tonight: the branch opens before the next e-mail window.
        assertThat(published(waiting, OrderNotification.Kind.POST_PICKUP)).isEqualTo(1);
    }

    private long published(String orderId, OrderNotification.Kind kind) {
        return events.stream(OrderNotification.class).filter(e -> e.kind() == kind && orderId.equals(e.orderId())).count();
    }

    private String parcel(String token, double start, String number) throws Exception {
        var item = customItem(false, WED, start, start + 1, "post", null, null);
        item.put("address", Map.of("line1", "Hauptplatz 1", "postalCode", "4020", "city", "Linz"));
        String id = saleOk(token, item);
        var order = orders.findById(UUID.fromString(id)).orElseThrow();
        order.getOrderItems().forEach(i -> i.setProductionStatus(ProductionStatus.FINISHED));
        order.setPaymentState(PaymentState.PAID);
        order.setAmountPaid(order.getTotal());
        order.getCustomer().setEmail("c" + id.substring(0, 8) + "@example.com");
        mvc.perform(patch("/api/orders/" + id + "/handed-over").header("Authorization", bearer(token))
                        .contentType(MediaType.APPLICATION_JSON).content(json(Map.of("handedOver", true, "trackingNumber", number))))
                .andExpect(status().isNoContent());
        return id;
    }
}
