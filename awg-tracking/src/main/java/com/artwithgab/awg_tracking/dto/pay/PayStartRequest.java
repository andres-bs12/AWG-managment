package com.artwithgab.awg_tracking.dto.pay;

import jakarta.validation.constraints.Pattern;

/** Optional body of "pay now": the page language, used for Stripe and the customer's e-mails. */
public record PayStartRequest(@Pattern(regexp = "de|en") String locale) {
}
