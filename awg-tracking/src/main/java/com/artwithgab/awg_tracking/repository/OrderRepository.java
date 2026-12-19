package com.artwithgab.awg_tracking.repository;

import com.artwithgab.awg_tracking.enums.CheckoutStatus;
import com.artwithgab.awg_tracking.model.Order;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;

import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

public interface OrderRepository extends JpaRepository<Order, UUID>, org.springframework.data.jpa.repository.JpaSpecificationExecutor<Order> {

    @org.springframework.data.jpa.repository.Lock(jakarta.persistence.LockModeType.PESSIMISTIC_WRITE)
    @Query("select o from Order o where o.id = :id")
    Optional<Order> findForHandover(@org.springframework.data.repository.query.Param("id") UUID id);

    /** The order behind a form link, without loading it: writers then read it once, already holding its row lock. */
    @Query("select o.id from Order o where o.formToken = :token")
    Optional<UUID> findIdByFormToken(@org.springframework.data.repository.query.Param("token") String token);

    @Query("select o from Order o join fetch o.customer where upper(o.code) = upper(:code)")
    Optional<Order> findByCodeIgnoreCase(String code);

    /** Scalar ownership check avoids caching an order before waiting for the schedule lock. */
    @Query("select o.formToken from Order o where upper(o.code) = upper(:code)")
    Optional<String> findFormTokenByCode(String code);

    @Query("select o from Order o join fetch o.customer where o.formToken = :formToken")
    Optional<Order> findByFormToken(String formToken);

    List<Order> findByHandedOverAtBeforeAndAnonymizedAtIsNull(java.time.Instant cutoff);

    /** Not handed over, not erased, and no item's handoff date on or after {@code day}. */
    @Query("select o from Order o where o.handedOver = false and o.anonymizedAt is null and not exists "
            + "(select i from OrderItem i where i.order = o and i.handoffDate >= :day)")
    List<Order> findStaleUnhandedBefore(@org.springframework.data.repository.query.Param("day") java.time.LocalDate day);

    List<Order> findByCustomerId(UUID customerId);

    boolean existsByCustomerId(UUID customerId);

    Optional<Order> findByIdempotencyKey(String idempotencyKey);

    long countByCheckoutStatusAndStatusNot(com.artwithgab.awg_tracking.enums.CheckoutStatus status, String orderStatus);

    @Query("select count(o) from Order o where o.source = com.artwithgab.awg_tracking.enums.OrderSource.WEB and o.checkoutStatus = :status and o.status <> 'CANCELLED' and lower(trim(o.customer.email)) = :email")
    long countPendingForEmail(CheckoutStatus status, String email);

    long countByCheckoutStatusAndCheckoutClientHashAndStatusNot(CheckoutStatus status, String clientHash, String orderStatus);

    boolean existsByCode(String code);

    /** Web orders still waiting for Stripe after their checkout expired. */
    List<Order> findByCheckoutStatusAndCheckoutExpiresAtBeforeAndStatusNot(CheckoutStatus status, Instant before, String orderStatus);

    Optional<Order> findByStripeSessionId(String sessionId);

    /** Staff search by code, customer name or phone digits (newest first). */
    @Query("select o from Order o join fetch o.customer c where o.anonymizedAt is null and ("
            + "upper(o.code) like upper(concat('%', :q, '%')) or upper(c.name) like upper(concat('%', :q, '%'))"
            + " or replace(replace(replace(c.phone, ' ', ''), '-', ''), '/', '') like concat('%', :digits, '%')) order by o.createdAt desc")
    List<Order> search(@org.springframework.data.repository.query.Param("q") String q,
                       @org.springframework.data.repository.query.Param("digits") String digits,
                       org.springframework.data.domain.Pageable page);

    @Query("select o from Order o join fetch o.customer where o.status <> 'CANCELLED' and o.checkoutStatus in :statuses order by o.createdAt desc")
    List<Order> findByCheckoutStatusIn(@org.springframework.data.repository.query.Param("statuses") java.util.Collection<CheckoutStatus> statuses);

    /** Paid web orders nobody on staff has looked at yet. */
    @Query("select o from Order o join fetch o.customer where o.status <> 'CANCELLED' and o.source = com.artwithgab.awg_tracking.enums.OrderSource.WEB"
            + " and o.checkoutStatus = com.artwithgab.awg_tracking.enums.CheckoutStatus.CONFIRMED and o.reviewedAt is null order by o.createdAt desc")
    List<Order> findUnreviewedWebOrders();

    /** Send link payments staff must check in Stripe (paid twice, wrong amount, cancelled order). */
    @Query("select o from Order o join fetch o.customer where o.onlinePaymentReview = true order by o.createdAt desc")
    List<Order> findByOnlinePaymentReviewTrueOrderByCreatedAtDesc();

    /** Active orders with a personalised ornament, not started and still without photos, painting before {@code before}. */
    @Query("select distinct o from Order o left join fetch o.customer join o.orderItems i where o.status <> 'CANCELLED' and o.anonymizedAt is null"
            + " and (o.checkoutStatus is null or o.checkoutStatus = com.artwithgab.awg_tracking.enums.CheckoutStatus.CONFIRMED)"
            + " and i.itemKind = com.artwithgab.awg_tracking.enums.ItemKind.CUSTOM and i.photos is empty and i.handedOver = false"
            + " and (i.productionStatus is null or i.productionStatus = com.artwithgab.awg_tracking.enums.ProductionStatus.NOT_STARTED)"
            + " and i.paintStart < :before")
    List<Order> findWithoutPhotosPaintingBefore(@org.springframework.data.repository.query.Param("before") java.time.LocalDateTime before);

    /** Active Post orders still without an address, with a parcel not shipped whose painting starts before {@code before}. */
    @Query("select distinct o from Order o left join fetch o.customer join o.orderItems i where o.status <> 'CANCELLED' and o.anonymizedAt is null"
            + " and (o.checkoutStatus is null or o.checkoutStatus = com.artwithgab.awg_tracking.enums.CheckoutStatus.CONFIRMED)"
            + " and (o.deliveryAddress.line1 is null or o.deliveryAddress.postalCode is null or o.deliveryAddress.city is null"
            + " or trim(o.deliveryAddress.line1) = '' or trim(o.deliveryAddress.postalCode) = '' or trim(o.deliveryAddress.city) = '')"
            + " and i.deliveryKind = com.artwithgab.awg_tracking.enums.DeliveryKind.POST and i.handedOver = false and i.paintStart < :before")
    List<Order> findPostWithoutAddressPaintingBefore(@org.springframework.data.repository.query.Param("before") java.time.LocalDateTime before);

    /** Send link payments requested before {@code before} and still not made. */
    @Query("select o from Order o join fetch o.customer where o.status <> 'CANCELLED' and o.onlinePaymentMode is not null"
            + " and o.paymentState <> com.artwithgab.awg_tracking.enums.PaymentState.PAID and o.onlinePaymentRequestedAt < :before order by o.onlinePaymentRequestedAt")
    List<Order> findOverdueOnlinePayments(@org.springframework.data.repository.query.Param("before") Instant before);

    /** Orders created in [from, to), with items, for the staff Statistics page. */
    @Query("select distinct o from Order o left join fetch o.orderItems where o.createdAt >= :from and o.createdAt < :to")
    List<Order> findCreatedBetween(@org.springframework.data.repository.query.Param("from") Instant from,
                                   @org.springframework.data.repository.query.Param("to") Instant to);

    /** Active orders with a Post item already handed to Post (the parcel, or part of it, left). */
    @Query("select distinct o from Order o left join fetch o.customer join o.orderItems i where o.status <> 'CANCELLED'"
            + " and o.anonymizedAt is null and i.deliveryKind = com.artwithgab.awg_tracking.enums.DeliveryKind.POST and i.handedOver = true")
    List<Order> findPostHandedOver();

    /** Active orders with a Post item still not handed to Post whose collection day is before {@code day}. */
    @Query("select distinct o from Order o join o.orderItems i where o.status <> 'CANCELLED' and o.anonymizedAt is null"
            + " and i.deliveryKind = com.artwithgab.awg_tracking.enums.DeliveryKind.POST and i.handedOver = false and i.handoffDate < :day")
    List<Order> findPostNotHandedBefore(@org.springframework.data.repository.query.Param("day") java.time.LocalDate day);

    List<Order> findByTrackingNumberIgnoreCaseAndStatusNot(String trackingNumber, String status);

    /** Active orders whose parcel post.at reported delivered at or after {@code since}. */
    @Query("select distinct o from Order o left join fetch o.customer where o.status <> 'CANCELLED' and o.anonymizedAt is null"
            + " and o.postDeliveredAt >= :since")
    List<Order> findPostDeliveredSince(@org.springframework.data.repository.query.Param("since") java.time.Instant since);

    /** Active orders with a Post item still not handed to Post (any day). */
    @Query("select distinct o from Order o left join fetch o.customer join o.orderItems i where o.status <> 'CANCELLED' and o.anonymizedAt is null"
            + " and i.deliveryKind = com.artwithgab.awg_tracking.enums.DeliveryKind.POST and i.handedOver = false")
    List<Order> findPostNotHanded();
}
