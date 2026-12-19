package com.artwithgab.awg_tracking.controller;

import com.artwithgab.awg_tracking.dto.order.ShipmentsDto;
import com.artwithgab.awg_tracking.service.PostTrackingService;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** Staff lists of parcels sent by Post, with their post.at state. */
@RestController
@RequestMapping("/api/shipments")
@RequiredArgsConstructor
public class ShipmentController {
    private final PostTrackingService tracking;
    private final com.artwithgab.awg_tracking.service.OrderService orders;

    @GetMapping
    public ShipmentsDto list() {
        return tracking.list();
    }

    /** Asks post.at now (at most every two minutes) and returns the updated lists. */
    @PostMapping("/check")
    public ShipmentsDto check() {
        return tracking.checkNow();
    }

    public record NumberRequest(String trackingNumber) {}

    /**
     * Corrects the tracking number of a parcel that left (it always leaves with one since 2026-12-19); the customer
     * gets the corrected number at the next check of post.at.
     */
    @PutMapping("/{orderId}/tracking-number")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void trackingNumber(@PathVariable java.util.UUID orderId, @RequestBody NumberRequest body) {
        orders.setTrackingNumber(orderId, body == null ? null : body.trackingNumber());
    }

    /**
     * Older endpoint: a parcel that left without a number was brought by the owner. Since 2026-12-19 none can be in
     * that state (POST_HAS_NUMBER, POST_DELIVERED); a parcel at home goes by hand through PATCH handed-over byHand.
     */
    @PostMapping("/{orderId}/by-hand")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void byHand(@PathVariable java.util.UUID orderId) {
        orders.setDeliveredByHand(orderId);
    }

    public record NoteRequest(String note) {}

    /** Staff note on the parcel; an empty note removes it. */
    @PutMapping("/{orderId}/note")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void note(@PathVariable java.util.UUID orderId, @RequestBody NoteRequest body) {
        tracking.saveNote(orderId, body == null ? null : body.note());
    }
}
