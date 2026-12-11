package com.artwithgab.awg_tracking.dto.form;

import com.artwithgab.awg_tracking.dto.common.AddressDto;
import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Email;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;

import java.util.List;

/**
 * Staff partial save of customer details and reference photos on an existing order
 * ({@code PUT /api/orders/{id}/customer-details}). Every field is optional; present values
 * follow the same validation rules as {@link CustomerFormRequest}.
 */
@JsonIgnoreProperties(ignoreUnknown = true)
public record StaffCustomerDetailsRequest(
        @Size(max = 120) String customerName,
        @Size(max = 40) String phone,
        @Email @Size(max = 200) String email,
        @Size(max = 20) List<@NotNull @Valid ItemFormRequest> items,
        @Valid AddressDto address,
        /** True: the customer has no e-mail (the stored one is cleared); false: unticked; null: unchanged. */
        Boolean noEmail,
        /** Same for the phone. */
        Boolean noPhone
) {
    public StaffCustomerDetailsRequest {
        if (email != null && email.length() <= 200) {
            String trimmed = email.trim();
            email = trimmed.isEmpty() ? null : trimmed;
        }
        if (address != null && isBlank(address.line1()) && isBlank(address.line2())
                && isBlank(address.city()) && isBlank(address.postalCode())) {
            address = null;
        }
        if (items != null) {
            items = items.stream()
                    .map(row -> row != null && row.photos() == null
                            ? new ItemFormRequest(row.orderItemId(), row.petName(), row.backName(), row.note(), List.of())
                            : row)
                    .toList();
        }
    }

    private static boolean isBlank(String value) {
        return value == null || value.isBlank();
    }
}
