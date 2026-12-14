package com.artwithgab.awg_tracking.dto.shop;

import com.artwithgab.awg_tracking.support.PostShipping;

import java.time.LocalDate;
import java.util.Optional;

/** preorder: the parcel is a pre-order sent after the season; the shop shows its month, not the dates. */
public record ShippingWindowDto(boolean available, LocalDate collectionDate, LocalDate arrivalFrom, LocalDate arrivalTo,
                                boolean preorder) {
    public static ShippingWindowDto from(Optional<PostShipping.Window> window) {
        return from(window, false);
    }

    public static ShippingWindowDto from(Optional<PostShipping.Window> window, boolean preorder) {
        return window.map(w -> new ShippingWindowDto(true, w.collectionDate(), w.arrivalFrom(), w.arrivalTo(), preorder))
                .orElseGet(() -> new ShippingWindowDto(false, null, null, null, false));
    }
}
