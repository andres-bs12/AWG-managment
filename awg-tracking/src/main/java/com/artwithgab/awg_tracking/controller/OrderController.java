package com.artwithgab.awg_tracking.controller;

import com.artwithgab.awg_tracking.dto.form.CustomerFormViewDto;
import com.artwithgab.awg_tracking.dto.form.StaffCustomerDetailsRequest;
import com.artwithgab.awg_tracking.dto.order.*;
import com.artwithgab.awg_tracking.exception.BadRequestException;
import com.artwithgab.awg_tracking.service.FormService;
import com.artwithgab.awg_tracking.service.OrderService;
import com.artwithgab.awg_tracking.support.IdempotencyKeys;
import jakarta.validation.ConstraintViolation;
import jakarta.validation.Valid;
import jakarta.validation.Validator;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;
import org.springframework.web.multipart.MultipartHttpServletRequest;
import tools.jackson.databind.ObjectMapper;

import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

@RestController
@RequestMapping("/api/orders")
@RequiredArgsConstructor
public class OrderController {
    private final OrderService orderService;
    private final FormService formService;
    private final ObjectMapper objectMapper;
    private final Validator validator;

    @GetMapping(params = "!code")
    public SalesPageDto list(@RequestParam(required = false) String state,
                             @RequestParam(required = false) String source,
                             @RequestParam(required = false) @org.springframework.format.annotation.DateTimeFormat(iso = org.springframework.format.annotation.DateTimeFormat.ISO.DATE) java.time.LocalDate from,
                             @RequestParam(required = false) @org.springframework.format.annotation.DateTimeFormat(iso = org.springframework.format.annotation.DateTimeFormat.ISO.DATE) java.time.LocalDate to,
                             @RequestParam(defaultValue = "0") int page,
                             @RequestParam(defaultValue = "20") int size,
                             @RequestParam(required = false) String query,
                             @RequestParam(required = false) java.util.UUID market,
                             @RequestParam(required = false) Boolean preorder,
                             @RequestParam(required = false) String handover) {
        return orderService.listSales(state, source, from, to, page, size, query, market, false, preorder, handover);
    }

    @GetMapping(params = "code")
    public OrderDto byCode(@RequestParam String code) {
        return orderService.getOrderByCode(code);
    }

    /** Staff search by code, name or phone; at least 2 characters. */
    @GetMapping("/search")
    public java.util.List<com.artwithgab.awg_tracking.dto.order.OrderSummaryDto> search(@RequestParam("q") String q) {
        return orderService.search(q);
    }

    /** Web orders waiting for Stripe or flagged for review (amount mismatch). */
    @GetMapping("/attention")
    public java.util.List<com.artwithgab.awg_tracking.dto.order.OrderSummaryDto> attention() {
        return orderService.needingAttention();
    }

    @PostMapping("/{id}/reviewed")
    public OrderDto reviewed(@PathVariable UUID id) {
        return orderService.markReviewed(id);
    }

    @GetMapping("/{id}")
    public OrderDto get(@PathVariable UUID id) {
        return orderService.getOrder(id);
    }

    @GetMapping("/{id}/bundle")
    public OrderBundleDto bundle(@PathVariable UUID id) {
        return orderService.getOrderBundle(id);
    }

    @PostMapping
    public ResponseEntity<OrderDto> createSale(@Valid @RequestBody CreateSaleRequest body,
                                               @RequestHeader(value = IdempotencyKeys.HEADER, required = false) String idempotencyKey) {
        if (idempotencyKey != null) IdempotencyKeys.validate(idempotencyKey);
        OrderService.SaleResult result = orderService.createSale(body, idempotencyKey);
        return ResponseEntity.status(result.created() ? HttpStatus.CREATED : HttpStatus.OK).body(result.order());
    }

    @PatchMapping("/{id}/items/{itemId}/status")
    public ResponseEntity<Void> setItemStatus(@PathVariable UUID id, @PathVariable UUID itemId, @Valid @RequestBody ItemStatusRequest body) {
        orderService.setItemStatus(id, itemId, body.status());
        return ResponseEntity.noContent().build();
    }

    /**
     * Change one ornament's handoff: a market pickup takes {@code marketDayId} and {@code pickupHour}; a Post
     * ornament takes {@code postDate}, which moves the whole parcel of the order.
     */
    @PatchMapping("/{id}/items/{itemId}/handoff")
    public ResponseEntity<Void> setItemHandoff(@PathVariable UUID id, @PathVariable UUID itemId, @RequestBody ItemHandoffRequest body) {
        orderService.changeItemHandoff(id, itemId, body.marketDayId(), body.pickupHour(), body.postDate());
        return ResponseEntity.noContent().build();
    }

    public record ItemHandoffRequest(UUID marketDayId, Double pickupHour, java.time.LocalDate postDate) {}

    /** Sets one ornament's staff-only note; a blank note clears it. */
    @PatchMapping("/{id}/items/{itemId}/staff-note")
    public ResponseEntity<Void> setItemStaffNote(@PathVariable UUID id, @PathVariable UUID itemId, @RequestBody StaffNoteRequest body) {
        orderService.setItemStaffNote(id, itemId, body == null ? null : body.note());
        return ResponseEntity.noContent().build();
    }

    public record StaffNoteRequest(String note) {}

    @RequestMapping(path = "/{id}/handed-over", method = {RequestMethod.PATCH, RequestMethod.PUT})
    public ResponseEntity<Void> setHandedOver(@PathVariable UUID id, @Valid @RequestBody HandedOverRequest body) {
        orderService.setHandedOver(id, body.handedOver(), body.itemIds(), body.trackingNumber(), body.collectMethod());
        return ResponseEntity.noContent().build();
    }

    @PostMapping("/{id}/cancel")
    public org.springframework.http.ResponseEntity<Void> cancel(@PathVariable UUID id, @RequestBody(required = false) CancelRequest body) {
        orderService.cancelOrder(id, body == null ? null : body.reason());
        return org.springframework.http.ResponseEntity.noContent().build();
    }

    public record CancelRequest(String reason) {}

    /** Change the price of a stall sale (discount); body {@code {"chargedTotal": 90}}. */
    @PatchMapping("/{id}/price")
    public OrderDto setPrice(@PathVariable UUID id, @Valid @RequestBody PriceRequest body) {
        return orderService.updateChargedTotal(id, body.chargedTotal());
    }

    public record PriceRequest(
            @jakarta.validation.constraints.NotNull @jakarta.validation.constraints.DecimalMin(value = "0.00", message = "The price can't be negative")
            @jakarta.validation.constraints.Digits(integer = 8, fraction = 2) java.math.BigDecimal chargedTotal) {}

    /** Move a stall sale to the market it happened at; body {@code {"marketDayId": "..."}}. */
    @PatchMapping("/{id}/market")
    public OrderDto setMarket(@PathVariable UUID id, @Valid @RequestBody MarketRequest body) {
        return orderService.changeSaleMarket(id, body.marketDayId());
    }

    public record MarketRequest(@jakarta.validation.constraints.NotNull UUID marketDayId) {}

    @PatchMapping("/{id}/payment-state")
    public OrderDto setPaymentState(@PathVariable UUID id, @Valid @RequestBody PaymentStateRequest body) {
        return orderService.updatePaymentState(id, body.state(), body.method(), body.amountPaid());
    }

    /** Multipart: part "payload" (JSON StaffCustomerDetailsRequest) plus file parts "photo-{id}". */
    @PutMapping(value = "/{id}/customer-details", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public CustomerFormViewDto saveCustomerDetails(@PathVariable UUID id, MultipartHttpServletRequest request) {
        MultipartFile payloadPart = request.getFile("payload");
        String json = payloadPart != null ? readPart(payloadPart) : request.getParameter("payload");
        if (json == null || json.isBlank()) throw new BadRequestException("The request could not be read.");
        StaffCustomerDetailsRequest payload;
        try {
            payload = objectMapper.readValue(json, StaffCustomerDetailsRequest.class);
        } catch (RuntimeException e) {
            throw new BadRequestException("The request could not be read.");
        }
        Set<ConstraintViolation<StaffCustomerDetailsRequest>> violations = validator.validate(payload);
        if (!violations.isEmpty()) {
            var v = violations.iterator().next();
            throw new BadRequestException("Invalid " + v.getPropertyPath() + ": " + v.getMessage())
                    .code("VALIDATION").field(v.getPropertyPath().toString());
        }
        Map<String, MultipartFile> files = new HashMap<>();
        request.getFileMap().forEach((name, file) -> {
            if (name.startsWith("photo-")) files.put(name, file);
        });
        // 60 redrawn photos of 1 MB fit the 64 MB request; the form's own limit is six per ornament.
        if (files.size() > 60) throw new BadRequestException("Too many photos.").code("TOO_MANY_PHOTOS").field("photos");
        return formService.saveCustomerDetails(id, payload, files);
    }

    private static String readPart(MultipartFile part) {
        try {
            if (part.getSize() > 200_000) throw new BadRequestException("The request is too large.");
            return new String(part.getBytes(), StandardCharsets.UTF_8);
        } catch (java.io.IOException e) {
            throw new BadRequestException("The request could not be read.");
        }
    }
}
