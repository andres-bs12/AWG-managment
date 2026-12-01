package com.artwithgab.awg_tracking.dto.order;

import com.artwithgab.awg_tracking.dto.common.PhotoDto;
import com.artwithgab.awg_tracking.enums.CustomColor;
import com.artwithgab.awg_tracking.enums.CustomFinish;
import com.artwithgab.awg_tracking.enums.ItemKind;
import com.artwithgab.awg_tracking.enums.ProductionStatus;

import com.fasterxml.jackson.annotation.JsonInclude;

import java.math.BigDecimal;
import java.util.List;

/** Mirrors `OrderItem`. `backName` is the name painted on the back (OrderItem.nameInOrnament). */
public record OrderItemDto(
        String id,
        String orderId,
        ItemKind kind,
        String petName,
        boolean withName,
        CustomColor color,
        CustomFinish finish,
        /** big / medium for custom ornaments, null for finished pieces. */
        com.artwithgab.awg_tracking.enums.OrnamentSize size,
        String backName,
        String note,
        BigDecimal cost,
        ProductionStatus productionStatus,
        List<PhotoDto> photos,
        boolean formComplete,
        boolean handedOver,
        DeliveryDto delivery,
        String marketOrnamentId,
        /** Staff-only comment; null (and so absent from the JSON) in customer-facing views. */
        @JsonInclude(JsonInclude.Include.NON_NULL) String staffNote
) {
}
