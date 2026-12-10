package com.artwithgab.awg_tracking.controller;

import com.artwithgab.awg_tracking.dto.pay.PayStartRequest;
import com.artwithgab.awg_tracking.dto.pay.PayStartResponse;
import com.artwithgab.awg_tracking.dto.pay.PayViewDto;
import com.artwithgab.awg_tracking.security.RateLimiter;
import com.artwithgab.awg_tracking.service.OnlinePaymentService;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * Send link, customer side: the form token in the customer's link opens the payment of a stall sale.
 * The amount always comes from the order; the response is the Stripe page to open.
 */
@RestController
@RequestMapping("/api/pay")
@RequiredArgsConstructor
public class PayController {
    private final OnlinePaymentService onlinePayments;
    private final RateLimiter rateLimiter;

    @GetMapping("/{token}")
    public PayViewDto view(@PathVariable String token, HttpServletRequest request) {
        rateLimiter.check("pay", request.getRemoteAddr(), 60);
        return onlinePayments.view(token);
    }

    @PostMapping("/{token}")
    public PayStartResponse start(@PathVariable String token, @Valid @RequestBody(required = false) PayStartRequest body,
                                  HttpServletRequest request) {
        rateLimiter.check("pay-start", request.getRemoteAddr(), 10);
        return onlinePayments.start(token, body == null ? null : body.locale());
    }
}
