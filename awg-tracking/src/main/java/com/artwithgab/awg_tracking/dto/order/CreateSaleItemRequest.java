package com.artwithgab.awg_tracking.dto.order;

import com.artwithgab.awg_tracking.dto.common.AddressDto;
import com.artwithgab.awg_tracking.enums.CustomColor;
import com.artwithgab.awg_tracking.enums.CustomFinish;
import com.artwithgab.awg_tracking.enums.DeliveryKind;
import com.artwithgab.awg_tracking.enums.ItemKind;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;

import java.time.LocalDate;
import java.util.UUID;

/**
 * Mirrors `CreateSaleItemInput`. The price is NOT part of the request: the server computes it.
 * Conditional rules (custom → paint slot, market custom → pickup hour, ...) live in OrderService.
 */
public record CreateSaleItemRequest(
        @NotNull ItemKind kind,
        boolean withName,
        CustomColor color,
        CustomFinish finish,
        /** Required for custom ornaments: big (10 cm) or medium (8 cm). */
        com.artwithgab.awg_tracking.enums.OrnamentSize size,
        LocalDate paintDate,
        Double paintStart,
        Double paintEnd,
        @NotNull DeliveryKind deliveryKind,
        UUID marketId,
        UUID marketDayId,
        Double pickupHour,
        @Valid AddressDto address,
        String marketOrnamentId,
        /** Optional staff-only note; older clients omit it. */
        @Size(max = 1000) String staffNote
) {
    /** Constructor without the staff note, as older callers build it. */
    public CreateSaleItemRequest(ItemKind kind, boolean withName, CustomColor color, CustomFinish finish,
                                 com.artwithgab.awg_tracking.enums.OrnamentSize size, LocalDate paintDate,
                                 Double paintStart, Double paintEnd, DeliveryKind deliveryKind, UUID marketId,
                                 UUID marketDayId, Double pickupHour, AddressDto address, String marketOrnamentId) {
        this(kind, withName, color, finish, size, paintDate, paintStart, paintEnd, deliveryKind, marketId,
                marketDayId, pickupHour, address, marketOrnamentId, null);
    }
}
