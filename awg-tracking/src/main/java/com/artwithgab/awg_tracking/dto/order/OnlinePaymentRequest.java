package com.artwithgab.awg_tracking.dto.order;

import com.artwithgab.awg_tracking.enums.OnlinePaymentMode;
import jakarta.validation.constraints.DecimalMin;
import jakarta.validation.constraints.Digits;
import jakarta.validation.constraints.NotNull;

import java.math.BigDecimal;

/** Staff asks the customer to pay a sale online: the full balance, or a deposit (50 % of the total when omitted). */
public record OnlinePaymentRequest(
        @NotNull OnlinePaymentMode mode,
        @DecimalMin(value = "0.01", message = "A deposit must be more than 0") @Digits(integer = 8, fraction = 2) BigDecimal deposit
) {
}
