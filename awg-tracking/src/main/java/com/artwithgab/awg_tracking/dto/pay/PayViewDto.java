package com.artwithgab.awg_tracking.dto.pay;

import com.artwithgab.awg_tracking.enums.OnlinePaymentMode;

import java.math.BigDecimal;

/**
 * What the customer's link shows about paying online. {@code state}: {@code due} (pay {@code amountDue} now),
 * {@code changed} (the requested amount no longer fits the order: staff must set it again), {@code settled}
 * (nothing left to pay online) or {@code none} (no online payment requested). {@code balanceAfter} is what is left
 * to pay at pickup after this payment.
 */
public record PayViewDto(String code, String state, OnlinePaymentMode mode, BigDecimal amountDue, BigDecimal total,
                         BigDecimal amountPaid, BigDecimal balanceAfter, boolean available) {
}
