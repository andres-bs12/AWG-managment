package com.artwithgab.awg_tracking.dto.order;

import com.artwithgab.awg_tracking.enums.OnlinePaymentMode;

import java.math.BigDecimal;

/**
 * Send link: the online payment staff asked for, while it is not paid yet (null on the order otherwise).
 * {@code amountDue} is what the customer pays now; it is 0 when a deposit no longer fits the total
 * ({@code depositValid} false) and staff must set the amount again.
 */
public record OnlinePaymentDto(OnlinePaymentMode mode, BigDecimal amountDue, BigDecimal deposit, String requestedAt,
                               boolean overdue, boolean depositValid,
                               /** A delayed payment (e.g. SEPA) is on its way: staff changes wait for it. */
                               boolean processing) {
}
