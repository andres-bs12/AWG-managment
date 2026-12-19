package com.artwithgab.awg_tracking.dto.order;

import com.artwithgab.awg_tracking.enums.CustomColor;
import com.artwithgab.awg_tracking.enums.ItemKind;

import java.math.BigDecimal;
import java.util.List;

/**
 * One line in staff order search and in the "needs attention" list. {@code checkoutStatus} is null
 * for stall orders; {@code nextHandoffDate} is the earliest pickup/delivery date of the order.
 */
public record OrderSummaryDto(String id, String code, String customerName, String phone, String createdAt,
                              String paymentState, String checkoutStatus, BigDecimal total, int items,
                              String nextHandoffDate, boolean handedOver, String source, String status,
                              /** What was recorded as received, so lists can show the balance due. */
                              BigDecimal amountPaid, String soldAtMarketName, List<SaleItem> saleItems,
                              /** A paid web order staff has not marked as reviewed yet. */
                              boolean needsReview,
                              /** Send link: an online payment is requested and not made yet (painting waits for it). */
                              boolean awaitingOnlinePayment,
                              String onlinePaymentRequestedAt,
                              /** Send link: a paid online payment staff must check in Stripe. */
                              boolean onlinePaymentReview,
                              /** First paint day of a personalised ornament still without photos (not started); null if none. */
                              String photosMissingPaintDate,
                              /** A Post parcel is still to ship and the order has no address yet. */
                              boolean postAddressMissing,
                              /** A pre-order of the web shop: painted and sent after the season. */
                              boolean preorder) {
    public record SaleItem(String id, ItemKind kind, CustomColor color, String photoUrl, String marketOrnamentId) {}
}
