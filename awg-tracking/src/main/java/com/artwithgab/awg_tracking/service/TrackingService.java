package com.artwithgab.awg_tracking.service;

import com.artwithgab.awg_tracking.dto.common.AddressDto;
import com.artwithgab.awg_tracking.dto.tracking.TrackItemDto;
import com.artwithgab.awg_tracking.dto.tracking.TrackViewDto;
import com.artwithgab.awg_tracking.dto.tracking.TrackWhenDto;
import com.artwithgab.awg_tracking.enums.DeliveryKind;
import com.artwithgab.awg_tracking.enums.ProductionStatus;
import com.artwithgab.awg_tracking.exception.BadRequestException;
import com.artwithgab.awg_tracking.exception.ConflictException;
import com.artwithgab.awg_tracking.exception.ForbiddenException;
import com.artwithgab.awg_tracking.dto.order.DeliveryDto;
import com.artwithgab.awg_tracking.exception.ResourceNotFoundException;
import com.artwithgab.awg_tracking.model.Order;
import com.artwithgab.awg_tracking.model.OrderItem;
import com.artwithgab.awg_tracking.repository.OrderRepository;
import com.artwithgab.awg_tracking.support.AustrianPost;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.util.List;

/** Public Track page (by order code). Shows only harmless data: first name, pet names, handoff. */
@Service
@RequiredArgsConstructor
public class TrackingService {
    private final OrderRepository orderRepository;
    private final org.springframework.context.ApplicationEventPublisher events;
    private final CalendarService calendarService;
    private final ViewMapper mapper;
    private final FormLinkPolicy formLinks;

    /**
     * The address is personal data, so it is only returned with the order's form token
     * (kept by the customer's browser after the form), never for a code-only lookup.
     */
    @Transactional(readOnly = true)
    public TrackViewDto getByCode(String code, String formToken) {
        Order order = find(code);
        return view(order, ownsOrder(order, formToken) && !formLinks.isExpired(order));
    }

    /**
     * The customer adds or corrects the Vienna address until the order is handed over. The short public
     * code is not proof of ownership, so the long form token is required.
     */
    @Transactional
    public TrackViewDto updateViennaAddress(String code, String formToken, AddressDto address) {
        Order order = find(code);
        if (order.isCancelled() || !ownsOrder(order, formToken) || formLinks.isExpired(order)) {
            throw new ForbiddenException("Open the link from your order form to change the address.");
        }
        if (order.isUnconfirmedWeb()) {
            throw new ConflictException("Payment must be confirmed before changing the order.").code("PAYMENT_PENDING");
        }
        if (order.getOrderItems().stream().noneMatch(i -> i.getDeliveryKind() == DeliveryKind.DELIVERY)) {
            throw new BadRequestException("This order is not delivered in Vienna");
        }
        if (order.isHandedOver()) throw new ConflictException("This order was already delivered");
        if (!com.artwithgab.awg_tracking.support.ViennaAddress.isViennaPostal(address.postalCode())) {
            throw new BadRequestException("We only deliver inside Vienna (postal codes 1010–1230).")
                    .code("POSTAL_OUTSIDE_VIENNA").field("postalCode");
        }
        order.setDeliveryAddress(OrderService.toAddress(address));
        events.publishEvent(OrderNotification.from(order, OrderNotification.Kind.ADDRESS_CHANGED));
        return view(order, true);
    }

    static boolean ownsOrder(Order order, String formToken) {
        return formToken != null && java.security.MessageDigest.isEqual(
                formToken.getBytes(java.nio.charset.StandardCharsets.UTF_8),
                order.getFormToken().getBytes(java.nio.charset.StandardCharsets.UTF_8));
    }

    private static DeliveryDto withoutAddressUnless(DeliveryDto d, boolean include) {
        return include && d.kind() == DeliveryKind.DELIVERY ? d
                : new DeliveryDto(d.kind(), d.marketId(), d.marketName(), d.marketDayId(), d.pickupHour(), null,
                        d.deliveryDate(), d.arrivalFrom(), d.arrivalTo());
    }

    /** Codes generated before 2026-11-05 have fewer than 6 characters after "AWG". */
    static boolean isLegacyCode(String code) {
        return code == null || code.length() < 9;
    }

    private Order find(String code) {
        if (code == null || !code.trim().matches("(?i)AWG[A-Z0-9]{4,6}")) {
            throw new ResourceNotFoundException("Order not found. Check the code.").code("ORDER_NOT_FOUND");
        }
        return orderRepository.findByCodeIgnoreCase(code.trim())
                .orElseThrow(() -> new ResourceNotFoundException("Order not found. Check the code.").code("ORDER_NOT_FOUND"));
    }

    private TrackViewDto view(Order order, boolean owner) {
        CalendarIndex index = calendarService.snapshot();
        List<OrderItem> items = order.getOrderItems();
        OrderItem first = order.postItems().stream().findFirst()
                .orElse(items.isEmpty() ? null : items.getFirst());
        boolean shipped = order.isPostShipped();
        String status = order.isCancelled() ? "cancelled" : shipped ? "shipped" : order.isHandedOver() ? "delivered"
                : items.stream().allMatch(i -> i.getProductionStatus() == ProductionStatus.FINISHED) ? "ready" : "preparing";
        // Empty when unknown: the client shows a generic greeting in its own language.
        String name = order.getCustomer().publicName();
        // Codes from before AWG + 6 characters are short enough to guess: without the form token they
        // only show the status, not the customer's or pets' names.
        boolean personal = owner || !isLegacyCode(order.getCode());
        String firstName = name.isEmpty() || !personal ? "" : name.split("\\s+")[0];
        TrackWhenDto when = first == null ? new TrackWhenDto("unknown", null, null, null, null) : mapper.when(first, index);
        // An unshipped pre-order shows its month only (`when`): the planned days stay on the server.
        boolean month = ViewMapper.unshippedPreorder(order);
        return new TrackViewDto(
                order.getTotal(),
                order.getPaymentState(),
                order.getCode(),
                status,
                firstName,
                items.stream().map(i -> new TrackItemDto(i.getCustomColor(), i.getCustomFinish(), i.getOrnamentSize(), i.getCost(),
                        personal ? ViewMapper.nz(i.getPetName()) : "", i.getItemKind(), i.getProductionStatus(), i.isWithName(),
                        personal ? ViewMapper.nz(i.getNameInOrnament()) : "", i.getDeliveryKind(),
                        month ? null : i.getArrivalFrom(), month ? null : i.getArrivalTo(), i.isHandedOver())).toList(),
                first == null ? null : month && first.getDeliveryKind() == DeliveryKind.POST ? ViewMapper.withoutDates(withoutAddressUnless(mapper.delivery(first, index), owner)) : withoutAddressUnless(mapper.delivery(first, index), owner),
                when, personal ? AustrianPost.trackingUrl(order.getTrackingNumber()) : null,
                order.getDiscount() == null ? BigDecimal.ZERO : order.getDiscount(),
                personal && shipped ? PostTrackingService.publicState(order) : null,
                personal && shipped && "delivered".equals(PostTrackingService.publicState(order))
                        ? PostTrackingService.delivery(order).name().toLowerCase(java.util.Locale.ROOT) : null);
    }
}
