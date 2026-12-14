package com.artwithgab.awg_tracking.dto.pricing;

import java.math.BigDecimal;
import java.util.List;

/**
 * Current prices, the back-name letter limit and the read-only Post eligibility flag.
 * customPrice is the big (10 cm) personalised ornament, customMediumPrice the medium (8 cm) one.
 * preorderPaintFrom (ISO date) puts the web shop in pre-order mode: sold out for this season, painting from
 * that day on, Post only. Null means the normal season.
 * Revision 0 means server defaults.
 */
public record PricesDto(BigDecimal customPrice, BigDecimal customMediumPrice, BigDecimal finishedPrice, BigDecimal nameExtra,
                        BigDecimal shippingFee, List<String> postCollectionDays, boolean finishedWithCustom,
                        int backNameMax, String preorderPaintFrom, long revision) {
    /** The pre-order painting start, or null in the normal season. */
    @com.fasterxml.jackson.annotation.JsonIgnore
    public java.time.LocalDate preorderFrom() {
        return preorderPaintFrom == null ? null : java.time.LocalDate.parse(preorderPaintFrom);
    }
}
