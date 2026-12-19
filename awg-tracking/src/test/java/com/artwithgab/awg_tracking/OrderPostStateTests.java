package com.artwithgab.awg_tracking;

import com.artwithgab.awg_tracking.model.Order;
import org.junit.jupiter.api.Test;

import java.time.Instant;

import static org.assertj.core.api.Assertions.assertThat;

/** What an order remembers about its Post parcel, and what forgets it. */
class OrderPostStateTests {

    private static Order tracked() {
        Order o = new Order();
        o.setTrackingNumber("RR123456785AT");
        o.setPostStatusKey("readyForPickUp");
        o.setPostStatusLabel("Abholbereit");
        o.setPostStatusDetail("Sendung in Filiale/Partner/Shop abholbereit");
        o.setPostStatusPlace("PLZ 1210");
        o.setPostStatusAt(Instant.parse("2026-12-16T16:55:00Z"));
        o.setPostCheckedAt(Instant.parse("2026-12-18T08:00:00Z"));
        o.setPostDeliveredAt(Instant.parse("2026-12-18T08:00:00Z"));
        o.setPostOffCourse(true);
        o.setPostOwnerAlert("uncollected");
        o.markPostNumberTold();
        o.setPostPickupMailedAt(Instant.parse("2026-12-16T17:00:00Z"));
        o.setPostDeliveryMailedAt(Instant.parse("2026-12-18T11:00:00Z"));
        o.setPostNote("Neighbour took it");
        return o;
    }

    @Test
    void takingTheParcelBackForgetsThePostStateButNotWhatTheCustomerWasTold() {
        Order o = tracked();
        o.clearPostStatus();
        assertThat(o.getPostStatusKey()).isNull();
        assertThat(o.getPostStatusDetail()).isNull();
        assertThat(o.getPostDeliveredAt()).isNull();
        assertThat(o.isPostOffCourse()).isFalse();
        assertThat(o.getPostOwnerAlert()).isNull();
        assertThat(o.isPostNumberTold()).isTrue();
        assertThat(o.getPostPickupMailedAt()).isNotNull();
        assertThat(o.getPostDeliveryMailedAt()).isNotNull();
        assertThat(o.getPostNote()).isEqualTo("Neighbour took it");
    }

    @Test
    void anotherNumberIsAnotherParcelAndTheSameNumberInOtherLettersIsNot() {
        Order o = tracked();
        o.setTrackingNumber("rr123456785at");
        assertThat(o.isPostNumberTold()).isTrue();
        o.markPostNumberTold();
        assertThat(o.getPostPickupMailedAt()).isNotNull();
        o.setTrackingNumber("RR123456799AT");
        assertThat(o.isPostNumberTold()).isFalse();
        o.markPostNumberTold();
        assertThat(o.getPostMailNumber()).isEqualTo("RR123456799AT");
        assertThat(o.getPostPickupMailedAt()).isNull();
        assertThat(o.getPostDeliveryMailedAt()).isNull();
    }

    @Test
    void theDataRetentionErasesEveryTraceOfTheParcel() {
        Order o = tracked();
        o.erasePost();
        assertThat(o.getPostStatusKey()).isNull();
        assertThat(o.getPostStatusLabel()).isNull();
        assertThat(o.getPostStatusDetail()).isNull();
        assertThat(o.getPostStatusPlace()).isNull();
        assertThat(o.getPostStatusAt()).isNull();
        assertThat(o.getPostCheckedAt()).isNull();
        assertThat(o.getPostDeliveredAt()).isNull();
        assertThat(o.isPostOffCourse()).isFalse();
        assertThat(o.getPostOwnerAlert()).isNull();
        assertThat(o.getPostMailNumber()).isNull();
        assertThat(o.getPostPickupMailedAt()).isNull();
        assertThat(o.getPostDeliveryMailedAt()).isNull();
        assertThat(o.getPostNote()).isNull();
    }
}
