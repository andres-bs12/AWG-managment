package com.artwithgab.awg_tracking.controller;

import com.artwithgab.awg_tracking.dto.order.OnlinePaymentRequest;
import com.artwithgab.awg_tracking.dto.order.OrderDto;
import com.artwithgab.awg_tracking.service.OnlinePaymentService;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.UUID;

/** Send link, staff side: ask a remote customer to pay a sale online, change the amount, or stop asking. */
@RestController
@RequestMapping("/api/orders/{id}/online-payment")
@RequiredArgsConstructor
public class OnlinePaymentController {
    private final OnlinePaymentService onlinePayments;

    @PutMapping
    public OrderDto request(@PathVariable UUID id, @Valid @RequestBody OnlinePaymentRequest body) {
        return onlinePayments.request(id, body.mode(), body.deposit());
    }

    @DeleteMapping
    public OrderDto stop(@PathVariable UUID id) {
        return onlinePayments.stop(id);
    }
}
