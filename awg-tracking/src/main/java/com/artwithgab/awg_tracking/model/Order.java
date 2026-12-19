package com.artwithgab.awg_tracking.model;

import com.artwithgab.awg_tracking.enums.CheckoutStatus;
import com.artwithgab.awg_tracking.enums.DeliveryKind;
import com.artwithgab.awg_tracking.enums.OrderSource;
import com.artwithgab.awg_tracking.enums.PaymentMethod;
import com.artwithgab.awg_tracking.enums.PaymentState;
import jakarta.persistence.*;
import lombok.Getter;
import lombok.NoArgsConstructor;
import lombok.Setter;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

@Entity
@Table(name = "orders")
@Getter
@Setter
@NoArgsConstructor
public class Order {

    @Id
    @GeneratedValue(strategy = GenerationType.UUID)
    private UUID id;

    /** Optimistic lock: concurrent writers get 409 CONFLICT instead of overwriting each other. */
    @jakarta.persistence.Version
    private long version;

    /** Public code (AWG + 6 characters; older orders have 4). Used by Track and in links. */
    @Column(nullable = false, unique = true)
    private String code;

    @OneToMany(mappedBy = "order", cascade = CascadeType.ALL, orphanRemoval = true)
    @OrderBy("position ASC")
    private List<OrderItem> orderItems = new ArrayList<>();

    @Column(nullable = false, precision = 10, scale = 2)
    private BigDecimal total = BigDecimal.ZERO;

    /** Staff discount at the stall: list price minus what was charged. {@code total} is already net of it. */
    @Column(nullable = false, precision = 10, scale = 2)
    private BigDecimal discount = BigDecimal.ZERO;

    /** Money received so far: 0 unpaid, the deposit amount (50 % by default), or the total. */
    @Column(nullable = false, precision = 10, scale = 2)
    private BigDecimal amountPaid = BigDecimal.ZERO;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false)
    private PaymentState paymentState = PaymentState.UNPAID;

    /** How the last payment arrived. Informational only: the app never charges. */
    @Enumerated(EnumType.STRING)
    private PaymentMethod paymentMethod;

    @Column(nullable = false)
    private boolean handedOver = false;

    @Column(nullable = false)
    private boolean formSubmitted = false;

    /** Long random secret for the customer form (write access). Never shown on public pages. */
    @Column(name = "form_token", nullable = false, unique = true)
    private String formToken;

    @JoinColumn(name = "customer_id", nullable = false)
    @ManyToOne(fetch = FetchType.LAZY)
    private Customer customer;

    /** Set when at least one item is delivered in Vienna. */
    @Embedded
    private Address deliveryAddress;

    @Column(nullable = false)
    private Instant createdAt;

    // ─── Web shop (null / default for stall sales) ──────────────────────────

    /** Null on rows created before the web shop existed; treat as STALL. */
    @Enumerated(EnumType.STRING)
    private OrderSource source = OrderSource.STALL;

    @Enumerated(EnumType.STRING)
    private CheckoutStatus checkoutStatus;

    @Column(unique = true)
    private String stripeSessionId;

    /** A PENDING web order is released after this instant. */
    private Instant checkoutExpiresAt;

    /** Client network address for limiting pending checkouts; cleared after payment. */
    @Column(length = 64)
    private String checkoutClientHash;

    /** Handoff fee charged once per order and included in total. */
    @Column(precision = 10, scale = 2)
    private BigDecimal deliveryFee;

    @Column(length = 40)
    private String trackingNumber;

    // ─── Post parcel status from post.at (PostTrackingService); cleared when the tracking number changes ─────

    /** post.at's state key of the parcel, e.g. inDistribution, readyForPickUp, delivered; null until first checked. */
    @Column(length = 40)
    private String postStatusKey;

    /** post.at's German label of that state ("In Verteilung"), shown to staff as Post writes it. */
    @Column(length = 80)
    private String postStatusLabel;

    /** post.at's one-line description of the latest event ("Sendung an Empfänger∗in übergeben"). */
    @Column(length = 200)
    private String postStatusDetail;

    /** Where the latest event happened: a depot or post office ("PLZ 1210"), never the customer's address. */
    @Column(length = 120)
    private String postStatusPlace;

    /** When the latest event happened, as post.at reports it. */
    private Instant postStatusAt;

    /** When the server last asked post.at about this parcel. */
    private Instant postCheckedAt;

    /** When post.at reported the parcel delivered; the server stops checking it. */
    private Instant postDeliveredAt;

    /**
     * post.at showed the parcel coming back or in a state the app does not know. It stays set while the number stays:
     * a returned parcel ends "delivered" too (to the sender), and the customer must not read that it arrived.
     */
    @Column(nullable = false)
    private boolean postOffCourse;

    /** The last reason the owner was alerted about beyond a change of state ("stalled", "uncollected"). */
    @Column(length = 40)
    private String postOwnerAlert;

    // Parcel e-mails to the customer go once per tracking number, whatever staff undo and redo in between.

    /** The tracking number the customer was last told by e-mail ("on its way", the number, pick-up or delivery mail). */
    @Column(length = 40)
    private String postMailNumber;

    /** When the customer was e-mailed that the parcel waits at a post office (valid for {@link #postMailNumber}). */
    private Instant postPickupMailedAt;

    /** When the after-delivery e-mail went out (valid for {@link #postMailNumber}). */
    private Instant postDeliveryMailedAt;

    /** Staff note on the Post parcel for anything special ("the neighbour took it"). Not part of the post.at state. */
    @Column(length = 300)
    private String postNote;

    /**
     * Forgets what post.at said: the parcel was taken back, or its number changed. What the customer was told stays,
     * tied to {@link #postMailNumber}: the same parcel sent again is not announced twice.
     */
    public void clearPostStatus() {
        postStatusKey = null;
        postStatusLabel = null;
        postStatusDetail = null;
        postStatusPlace = null;
        postStatusAt = null;
        postCheckedAt = null;
        postDeliveredAt = null;
        postOffCourse = false;
        postOwnerAlert = null;
    }

    /** State key of a Post parcel the owner brought to the customer himself (owner, 2026-12-19): no tracking number. */
    public static final String BY_HAND = "byHand";

    /** The owner delivered the parcel in person: it is delivered now and post.at is never asked about it. */
    public void markDeliveredByHand(Instant now) {
        clearPostStatus();
        trackingNumber = null;
        postStatusKey = BY_HAND;
        postStatusLabel = "By hand";
        postStatusAt = now;
        postDeliveredAt = now;
    }

    /** Whether the owner delivered this parcel himself. */
    public boolean isDeliveredByHand() {
        return BY_HAND.equals(postStatusKey) && postDeliveredAt != null;
    }

    /**
     * State key of a parcel handed to Post without a tracking number before a number became required (owner,
     * 2026-12-19). Migration V30 closed those as delivered, silently: how it ended is unknown, post.at is never asked
     * and the customer gets no parcel e-mail for it.
     */
    public static final String CLOSED = "closed";

    /** Whether this parcel was closed as delivered without a tracking number (see {@link #CLOSED}). */
    public boolean isPostClosed() {
        return CLOSED.equals(postStatusKey) && postDeliveredAt != null;
    }

    /** Whether the customer was already told this parcel's number by e-mail. */
    public boolean isPostNumberTold() {
        return trackingNumber != null && trackingNumber.equalsIgnoreCase(postMailNumber);
    }

    /** The customer is being told this parcel's number: what was sent for another number no longer counts. */
    public void markPostNumberTold() {
        if (isPostNumberTold()) return;
        postMailNumber = trackingNumber;
        postPickupMailedAt = null;
        postDeliveryMailedAt = null;
    }

    /** Erases every trace of the parcel (data retention). */
    public void erasePost() {
        clearPostStatus();
        postMailNumber = null;
        postPickupMailedAt = null;
        postDeliveryMailedAt = null;
        postNote = null;
    }

    /** Language of customer e-mails, chosen by the customer in the shop or QR form ("de" or "en"). */
    @Column(nullable = false, length = 2)
    private String locale = "de";

    /** When staff confirmed they saw a new web order; null keeps it in "Needs attention". Stall sales start reviewed. */
    private Instant reviewedAt;

    // ─── Send link: online payment of a stall sale (null mode = none requested) ─────

    /** What staff asked the customer to pay online; null when no online payment is requested. */
    @Enumerated(EnumType.STRING)
    @Column(length = 16)
    private com.artwithgab.awg_tracking.enums.OnlinePaymentMode onlinePaymentMode;

    /** Deposit asked for in {@code DEPOSIT} mode (more than 0 and less than the total). */
    @Column(precision = 10, scale = 2)
    private BigDecimal onlinePaymentDeposit;

    /** When staff last asked for the online payment; after 48 h without payment the order needs attention. */
    private Instant onlinePaymentRequestedAt;

    /** The customer got the order confirmation e-mail; set where the event is published (one per order). */
    @Column(name = "confirmation_sent", nullable = false)
    private boolean confirmationSent = false;

    /** Taken as a pre-order after the season: until it ships the customer is told the month, not a delivery date. */
    @Column(nullable = false)
    private boolean preorder = false;

    // ─── Attribution of a web order (V28): where the customer came from; null for stall sales ─────

    @Column(length = 100)
    private String utmSource;

    @Column(length = 100)
    private String utmMedium;

    @Column(length = 100)
    private String utmCampaign;

    @Column(length = 100)
    private String utmContent;

    @Column(length = 100)
    private String utmTerm;

    /** Host of the site that linked to the shop (e.g. "instagram.com"), never the full address. */
    @Column(length = 255)
    private String referrerHost;

    /** First page of the visit, without its query string (e.g. "/buy"). */
    @Column(length = 200)
    private String landingPath;

    /** A paid online payment staff must check in Stripe; "Mark reviewed" clears it. */
    @Column(nullable = false)
    private boolean onlinePaymentReview = false;

    /** Online payment requested and not settled: painting and handover wait for it. */
    public boolean isAwaitingOnlinePayment() {
        return onlinePaymentMode != null && !isCancelled() && paymentState != PaymentState.PAID;
    }

    /** Owner, 2026-12-10: an online payment not made within 48 h shows in "Needs attention"; staff decides. */
    public static final java.time.Duration ONLINE_PAYMENT_ATTENTION_AFTER = java.time.Duration.ofHours(48);

    public boolean isOnlinePaymentOverdue(Instant now) {
        return isAwaitingOnlinePayment() && onlinePaymentRequestedAt != null
                && !now.isBefore(onlinePaymentRequestedAt.plus(ONLINE_PAYMENT_ATTENTION_AFTER));
    }

    /** Total minus what was received, never negative. */
    public BigDecimal balanceDue() {
        BigDecimal paid = amountPaid == null ? BigDecimal.ZERO : amountPaid;
        return total.subtract(paid).max(BigDecimal.ZERO);
    }

    /**
     * What the customer pays online now: the balance in FULL mode, the deposit in DEPOSIT mode.
     * Zero when nothing is requested or the requested deposit no longer fits the total.
     */
    public BigDecimal onlineAmountDue() {
        if (!isAwaitingOnlinePayment()) return BigDecimal.ZERO;
        if (onlinePaymentMode == com.artwithgab.awg_tracking.enums.OnlinePaymentMode.FULL) return balanceDue();
        return isOnlineDepositValid() ? onlinePaymentDeposit : BigDecimal.ZERO;
    }

    /** A deposit only fits an unpaid order and must stay below the total (the price may change after the request). */
    public boolean isOnlineDepositValid() {
        return onlinePaymentDeposit != null && onlinePaymentDeposit.signum() > 0 && onlinePaymentDeposit.compareTo(total) < 0
                && paymentState == PaymentState.UNPAID;
    }

    public boolean needsReview() {
        return onlinePaymentReview
                || source == OrderSource.WEB && checkoutStatus == CheckoutStatus.CONFIRMED && reviewedAt == null && !isCancelled();
    }

    public List<OrderItem> postItems() {
        return orderItems.stream()
                .filter(item -> item.getDeliveryKind() == DeliveryKind.POST).toList();
    }

    public boolean isPostShipped() {
        var items = postItems();
        return !items.isEmpty() && items.stream().allMatch(OrderItem::isHandedOver);
    }

    /** True while a web order waits for payment: it holds slots but is hidden from agenda lists. */
    /** Client-generated key of a staff sale, so a double tap or retry returns the same order. */
    @Column(unique = true, length = 64)
    private String idempotencyKey;

    /** When the order was marked handed over; the form link expires and personal data is deleted after it. */
    private Instant handedOverAt;

    /** Set once the customer's personal data and photos were deleted (data retention). */
    private Instant anonymizedAt;

    @Column(nullable = false, length = 16)
    private String status = "ACTIVE";
    private Instant cancelledAt;
    @Column(length = 500)
    private String cancellationReason;

    public boolean isCancelled() { return "CANCELLED".equals(status); }

    public boolean isPaymentReview() {
        return checkoutStatus == CheckoutStatus.REVIEW;
    }

    /** Web order not (yet) safely paid: still in checkout or its payment needs a manual check. Kept out of production lists. */
    public boolean isUnconfirmedWeb() {
        return isAwaitingPayment() || isPaymentReview();
    }

    public boolean isAwaitingPayment() {
        return source == OrderSource.WEB && checkoutStatus == CheckoutStatus.PENDING;
    }
}
