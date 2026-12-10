package com.artwithgab.awg_tracking.repository;

import com.artwithgab.awg_tracking.enums.OnlinePaymentStatus;
import com.artwithgab.awg_tracking.model.OnlinePayment;
import org.springframework.data.jpa.repository.JpaRepository;

import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

public interface OnlinePaymentRepository extends JpaRepository<OnlinePayment, UUID> {
    Optional<OnlinePayment> findByStripeSessionId(String stripeSessionId);

    List<OnlinePayment> findByOrderIdAndStatus(UUID orderId, OnlinePaymentStatus status);

    /** Sessions whose hour is over but that no webhook closed: reconciled with Stripe. */
    List<OnlinePayment> findByStatusAndExpiresAtBefore(OnlinePaymentStatus status, Instant before);
}
