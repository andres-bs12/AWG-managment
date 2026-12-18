package com.artwithgab.awg_tracking.dto.order;

import java.time.Instant;
import java.time.LocalDate;
import java.util.List;

/**
 * Parcels that left by Post, for the staff "Sent" and "Delivered" lists. {@code lateToShip} counts orders whose Post
 * collection day has passed and that are still not handed to Post. {@code checkedAt} is the last check of post.at.
 */
public record ShipmentsDto(LocalDate today, int lateToShip, Instant checkedAt, List<Row> sent, List<Row> delivered) {

    /**
     * One parcel. {@code status} is the staff text of post.at's state ("On the way", "Ready for pick-up"), null until
     * post.at knows the number; {@code statusKey} is post.at's key. {@code attention} marks a parcel someone has to
     * act on: no tracking number, the customer was not reached, or it waits at a post office.
     */
    public record Row(String orderId, String code, String customerName, int ornaments, String city,
                      LocalDate sentOn, String trackingNumber, String trackingUrl,
                      String statusKey, String status, String statusPlace, Instant statusAt,
                      Instant checkedAt, Instant deliveredAt, boolean attention) {
    }
}
