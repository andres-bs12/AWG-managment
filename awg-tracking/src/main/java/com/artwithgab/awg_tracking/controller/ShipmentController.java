package com.artwithgab.awg_tracking.controller;

import com.artwithgab.awg_tracking.dto.order.ShipmentsDto;
import com.artwithgab.awg_tracking.service.PostTrackingService;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** Staff lists of parcels sent by Post, with their post.at state. */
@RestController
@RequestMapping("/api/shipments")
@RequiredArgsConstructor
public class ShipmentController {
    private final PostTrackingService tracking;

    @GetMapping
    public ShipmentsDto list() {
        return tracking.list();
    }

    /** Asks post.at now (at most every two minutes) and returns the updated lists. */
    @PostMapping("/check")
    public ShipmentsDto check() {
        return tracking.checkNow();
    }
}
