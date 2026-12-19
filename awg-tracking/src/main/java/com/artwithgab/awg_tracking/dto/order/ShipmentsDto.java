package com.artwithgab.awg_tracking.dto.order;

import java.time.Instant;
import java.time.LocalDate;
import java.util.List;

/**
 * Parcels that left by Post, for the staff "Sent" and "Delivered" lists. {@code lateToShip} counts orders whose Post
 * collection day has passed and that are still not handed to Post. {@code checkedAt} is the last check of post.at;
 * {@code postDown} says post.at has not answered for several checks, so the states may be old.
 */
public record ShipmentsDto(LocalDate today, int lateToShip, Instant checkedAt, boolean postDown, List<Row> sent, List<Row> delivered) {

    /**
     * One parcel. {@code status} is the staff text of post.at's state ("On the way", "Ready for pick-up"), null until
     * post.at knows the number; {@code statusKey} is post.at's key. {@code attention} marks a parcel someone has to
     * act on and {@code reason} says why: noNumber, pickup (waits at a post office and the customer could not be e-mailed),
     * uncollected (still there after five days), stalled (no scan for four days), returned (Post says it comes back) or
     * unknown (a state the app has no name for); a returned or unknown parcel never counts as delivered. {@code statusDetail} is post.at's own line for the last event
     * ("Sendung an Empfänger∗in übergeben"); {@code delivery} says how a delivered parcel reached the customer: hand,
     * mailbox, parcel_box, post_office (collected there) or other. {@code phone} and {@code address} are the customer's, to act without
     * opening the order. {@code mail} is the parcel e-mail the customer got last for this number (pickup, delivery)
     * and {@code mailAt} when. {@code note} is staff's.
     */
    public record Row(String orderId, String code, String customerName, String phone, String address, int ornaments, String city,
                      LocalDate sentOn, String trackingNumber, String trackingUrl,
                      String statusKey, String status, String statusDetail, String statusPlace, Instant statusAt,
                      Instant checkedAt, Instant deliveredAt, String delivery, boolean attention, String reason,
                      String mail, Instant mailAt, String note) {
    }
}
