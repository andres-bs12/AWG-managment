package com.artwithgab.awg_tracking.dto.pricing;

import java.math.BigDecimal;
import java.util.List;

/**
 * Current prices, the back-name letter limit and the read-only Post eligibility flag.
 * customPrice is the big (10 cm) personalised ornament, customMediumPrice the medium (8 cm) one.
 * preorderPaintFrom (ISO date): once the season has no room left or is over, the web shop takes pre-orders painted
 * from that day on and sent by Post. Null means it takes none. preorderNow starts them at once.
 * Revision 0 means server defaults.
 */
public record PricesDto(BigDecimal customPrice, BigDecimal customMediumPrice, BigDecimal finishedPrice, BigDecimal nameExtra,
                        BigDecimal shippingFee, List<String> postCollectionDays, boolean finishedWithCustom,
                        int backNameMax, String preorderPaintFrom, boolean preorderNow, long revision) {
    /** Staff started the pre-orders by hand: the web shop no longer sells the season's remaining room. */
    @com.fasterxml.jackson.annotation.JsonIgnore
    public boolean preorderForced() {
        return preorderPaintFrom != null && preorderNow;
    }

    /** The pre-order painting start, or null when the shop takes no pre-orders. */
    @com.fasterxml.jackson.annotation.JsonIgnore
    public java.time.LocalDate preorderFrom() {
        return preorderPaintFrom == null ? null : java.time.LocalDate.parse(preorderPaintFrom);
    }
}
