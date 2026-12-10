package com.artwithgab.awg_tracking.enums;

import com.fasterxml.jackson.annotation.JsonProperty;

/** What staff asked a remote customer to pay online (Send link): the whole balance or a deposit. */
public enum OnlinePaymentMode {
    @JsonProperty("full") FULL,
    @JsonProperty("deposit") DEPOSIT
}
