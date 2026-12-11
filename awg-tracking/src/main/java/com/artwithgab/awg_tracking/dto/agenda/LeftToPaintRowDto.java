package com.artwithgab.awg_tracking.dto.agenda;

import com.artwithgab.awg_tracking.enums.CustomColor;
import com.artwithgab.awg_tracking.enums.CustomFinish;
import com.artwithgab.awg_tracking.enums.DeliveryKind;
import com.artwithgab.awg_tracking.enums.OrnamentSize;
import com.artwithgab.awg_tracking.enums.PaymentState;
import com.artwithgab.awg_tracking.enums.ProductionStatus;

/**
 * One ornament that still has to be painted, with its paint session (if it has one) and its handoff.
 * Mirrors `LeftToPaintRow`.
 */
public record LeftToPaintRowDto(
        String itemId,
        String orderId,
        String orderCode,
        String customerName,
        String petName,
        CustomColor color,
        CustomFinish finish,
        OrnamentSize size,
        String backName,
        ProductionStatus productionStatus,
        /** Still waiting for the customer's photos or the name to paint. */
        boolean waitingForCustomer,
        String photoUrl,
        /** ISO date of the paint session; null when the ornament has no painting time. */
        String paintDate,
        Double startHour,
        Double endHour,
        /** The session's time is over and the ornament is not painted: same rule as the red sessions of the Agenda. */
        boolean late,
        DeliveryKind deliveryKind,
        /** ISO date of the pickup, Post day or Vienna delivery; null when not scheduled. */
        String handoffDate,
        Double pickupHour,
        String marketName,
        /** The order's payment: paid, deposit or unpaid. */
        PaymentState paymentState,
        /** The market day of a pickup, to change its hour; null for Post and Vienna. */
        String handoffMarketDayId
) {
}
