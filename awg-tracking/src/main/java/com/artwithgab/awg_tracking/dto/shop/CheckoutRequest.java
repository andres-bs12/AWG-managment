package com.artwithgab.awg_tracking.dto.shop;

import com.artwithgab.awg_tracking.dto.common.AddressDto;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;

import com.artwithgab.awg_tracking.enums.DeliveryKind;

import java.time.LocalDate;
import java.time.LocalTime;
import java.util.List;
import java.util.UUID;

/**
 * Web order. {@code deliveryKind} is "post" (default; needs {@code address} and {@code expectedArrivalTo}, or {@code preorder} for a pre-order) or "market"
 * (pickup at the stall on {@code deliveryDate} at {@code pickupTime}; no address, no delivery fee).
 * Photos come as multipart parts named photo-{id}.
 */
public record CheckoutRequest(
        @NotBlank @Size(max = 120) String customerName,
        @NotBlank @Email @Size(max = 200) String email,
        @NotBlank @Size(max = 40) String phone,
        @Valid AddressDto address,
        LocalDate deliveryDate,
        LocalDate expectedArrivalTo,
        DeliveryKind deliveryKind,
        UUID marketDayId,
        LocalTime pickupTime,
        @NotEmpty @Size(max = 10) @Valid List<ShopItemRequest> items,
        @AssertTrue(message = "Accept the terms to continue") boolean acceptTerms,
        /** Language for customer e-mails; optional, German when missing. */
        @jakarta.validation.constraints.Pattern(regexp = "de|en") String locale,
        /** The customer was offered a pre-order (sent after the season, no date shown) and agreed to it. */
        Boolean preorder,
        /** The shipping month the pre-order was shown with ("2027-03"); a later month is asked again. */
        java.time.YearMonth expectedShipMonth,
        /** Where the customer came from (UTM tags, referring host, landing page); optional. */
        @Valid com.artwithgab.awg_tracking.dto.common.AttributionDto attribution
) {
    public boolean isPickup() {
        return deliveryKind == DeliveryKind.MARKET;
    }
}
