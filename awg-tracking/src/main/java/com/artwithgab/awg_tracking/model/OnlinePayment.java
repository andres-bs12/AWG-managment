package com.artwithgab.awg_tracking.model;

import com.artwithgab.awg_tracking.enums.OnlinePaymentStatus;
import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.FetchType;
import jakarta.persistence.Id;
import jakarta.persistence.JoinColumn;
import jakarta.persistence.ManyToOne;
import jakarta.persistence.Table;
import lombok.Getter;
import lombok.NoArgsConstructor;
import lombok.Setter;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.UUID;

/** One Stripe Checkout Session opened for a Send link payment. Holds no personal data. */
@Entity
@Table(name = "online_payment")
@Getter
@Setter
@NoArgsConstructor
public class OnlinePayment {
    /** Assigned before calling Stripe, so it can be the idempotency key and the session metadata. */
    @Id
    private UUID id;
    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "order_id", nullable = false)
    private Order order;
    @Column(name = "stripe_session_id", nullable = false, unique = true)
    private String stripeSessionId;
    @Column(name = "checkout_url", nullable = false, length = 2000)
    private String checkoutUrl;
    @Column(nullable = false, precision = 10, scale = 2)
    private BigDecimal amount;
    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 16)
    private OnlinePaymentStatus status = OnlinePaymentStatus.OPEN;
    @Column(nullable = false)
    private Instant createdAt;
    @Column(nullable = false)
    private Instant expiresAt;
    private Instant paidAt;
}
