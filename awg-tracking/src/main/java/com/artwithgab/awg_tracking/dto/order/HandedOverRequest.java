package com.artwithgab.awg_tracking.dto.order;

import jakarta.validation.constraints.NotNull;

/**
 * {@code collectMethod}: the rest is collected in the same step (one transaction, one customer e-mail).
 * {@code byHand}: the owner brings the Post parcel himself, so no tracking number and only the thank-you e-mail.
 */
public record HandedOverRequest(@NotNull Boolean handedOver, java.util.List<java.util.UUID> itemIds, String trackingNumber,
                                com.artwithgab.awg_tracking.enums.PaymentMethod collectMethod, Boolean byHand) {
    public HandedOverRequest(Boolean handedOver, java.util.List<java.util.UUID> itemIds, String trackingNumber) {
        this(handedOver, itemIds, trackingNumber, null, null);
    }

    public HandedOverRequest(Boolean handedOver, java.util.List<java.util.UUID> itemIds, String trackingNumber,
                             com.artwithgab.awg_tracking.enums.PaymentMethod collectMethod) {
        this(handedOver, itemIds, trackingNumber, collectMethod, null);
    }
}
