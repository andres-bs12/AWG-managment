package com.artwithgab.awg_tracking.dto.pay;

/** Stripe Checkout page to open; it lives for an hour, so the customer's link never carries it. */
public record PayStartResponse(String checkoutUrl) {
}
