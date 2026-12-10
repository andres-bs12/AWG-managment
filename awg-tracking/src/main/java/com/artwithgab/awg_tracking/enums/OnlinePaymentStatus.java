package com.artwithgab.awg_tracking.enums;

/** Life of one Stripe Checkout Session opened for a Send link payment. */
public enum OnlinePaymentStatus {
    /** The customer may still pay it. */
    OPEN,
    /** Completed with a delayed method (e.g. SEPA): the money is announced later by Stripe. */
    PROCESSING,
    /** Paid and recorded on the order. */
    PAID,
    /** Closed without payment (expired, replaced or cancelled). */
    EXPIRED,
    /** Paid, but not recorded automatically: staff checks it in Stripe (paid twice, wrong amount, cancelled order). */
    REVIEW
}
