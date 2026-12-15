package com.artwithgab.awg_tracking.dto.order;

import com.artwithgab.awg_tracking.enums.PaymentMethod;
import com.artwithgab.awg_tracking.enums.PaymentState;

import java.math.BigDecimal;
import java.util.List;

/**
 * Mirrors `Order`. `trackToken` is kept for the frontend type and equals the public code
 * (the separate track token was dropped, see docs/contracts-and-dtos.md §3).
 * `paymentEntries` is always empty: the app stores the payment state only.
 */
public record OrderDto(
        String id,
        String customerId,
        String code,
        String trackToken,
        String formToken,
        PaymentState paymentState,
        PaymentMethod paymentMethod,
        BigDecimal total,
        BigDecimal amountPaid,
        String createdAt,
        List<String> itemIds,
        boolean handedOver,
        String handedOverAt,
        String status,
        String cancelledAt,
        String cancellationReason,
        boolean paymentReview,
        List<Object> paymentEntries,
        String checkoutStatus,
        com.artwithgab.awg_tracking.enums.OrderSource source,
        String trackingNumber,
        String trackingUrl,
        /** A paid web order staff has not marked as reviewed yet. */
        boolean needsReview,
        String reviewedAt,
        /** Staff discount already taken off {@code total}; list price = total + discount. */
        BigDecimal discount,
        /** Stall market day the sale is counted for; null for web orders or when no stall was open. */
        String soldOnMarketDayId,
        String soldAtMarketName,
        /** Send link: the online payment requested and not made yet; null otherwise. */
        OnlinePaymentDto onlinePayment,
        /** Send link: a paid online payment staff must check in Stripe. */
        boolean onlinePaymentReview,
        /** A web pre-order: painted and sent after the season. */
        boolean preorder,
        /** Where a web order came from; null for stall sales and orders without a source. */
        com.artwithgab.awg_tracking.dto.common.AttributionDto attribution
) {
}
