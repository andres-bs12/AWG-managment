package com.artwithgab.awg_tracking.dto.order;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;

/**
 * Post parcels for the staff Deliveries page: {@code toShipRows} (still at home), {@code sent} (with Austrian Post,
 * not delivered: since 2026-12-19 a parcel only leaves with a tracking number) and {@code delivered}.
 * {@code lateToShip} counts orders whose Post collection day has passed and that are still not handed to Post.
 * {@code checkedAt} is the last check of post.at; {@code postDown} says post.at has not answered for several checks,
 * so the states may be old. The MCP connector maps these lists itself and never serializes a whole row.
 */
public record ShipmentsDto(LocalDate today, int lateToShip, Instant checkedAt, boolean postDown, List<Row> sent, List<Row> delivered,
                           List<ToShipRow> toShipRows) {

    /**
     * One parcel. {@code status} is the staff text of post.at's state ("On the way", "Ready for pick-up"), null until
     * post.at knows the number; {@code statusKey} is post.at's key. {@code attention} marks a parcel someone has to
     * act on and {@code reason} says why: pickup (waits at a post office and the customer could not be e-mailed),
     * uncollected (still there after five days), stalled (no scan for four days), returned (Post says it comes back) or
     * unknown (a state the app has no name for); a returned or unknown parcel never counts as delivered. {@code statusDetail} is post.at's own line for the last event
     * ("Sendung an Empfänger∗in übergeben"); {@code delivery} says how a delivered parcel reached the customer: hand,
     * mailbox, parcel_box, post_office (collected there), other (Post does not say how, or a parcel handed to Post without a
     * number before 2026-12-19 that V30 closed as delivered: {@code statusKey} "closed", how it ended is unknown) or by_hand
     * (the owner brought it).
     * {@code phone} and {@code address} are the customer's, to act without opening the order. {@code mail} is the parcel
     * e-mail the customer got last for this number (pickup, delivery) and {@code mailAt} when. {@code note} is staff's.
     * <p>
     * Staff page only: {@code arrivalFrom}/{@code arrivalTo} the estimated arrival given to the customer;
     * {@code numberTold} the customer was e-mailed this tracking number; {@code pickupMailedAt} when the customer was
     * e-mailed that it waits at the post office; {@code noMailReason} why the customer has not been (or will not be)
     * e-mailed about it: noEmail (no address on file), later (the thank-you goes at a later check), undated (post.at
     * gave the delivery no time of its own) or tooOld (the delivery was learnt too late to write about it);
     * {@code petNames} and {@code photoUrl} of the ornaments in the parcel; {@code createdAt} when the order was
     * placed; {@code due} the balance still open, only when above zero.
     */
    public record Row(String orderId, String code, String customerName, String phone, String address, int ornaments, String city,
                      LocalDate sentOn, String trackingNumber, String trackingUrl,
                      String statusKey, String status, String statusDetail, String statusPlace, Instant statusAt,
                      Instant checkedAt, Instant deliveredAt, String delivery, boolean attention, String reason,
                      String mail, Instant mailAt, String note,
                      LocalDate arrivalFrom, LocalDate arrivalTo, boolean numberTold, Instant pickupMailedAt, String noMailReason,
                      List<String> petNames, String photoUrl, Instant createdAt, BigDecimal due) {
    }

    /**
     * A Post parcel still at home, for staff only. {@code itemIds} are the Post ornaments still at home; hand exactly
     * these over (with a tracking number, or by hand). {@code postDay} is the earliest Post
     * collection day among them and {@code late} says it passed; {@code ready} every one of them is painted.
     * {@code waitingForPhotos} / {@code waitingForName}: an unpainted custom ornament still lacks its photos / its
     * back name. {@code addressMissing}: no street, postcode and city yet ({@code address} is the line staff copy,
     * {@code city} postcode and city). {@code due} the balance still open, only when above zero;
     * {@code paymentPending} an online payment is requested and not settled, or a paid one waits for a check in Stripe.
     */
    public record ToShipRow(String orderId, String code, String customerName, String phone, List<String> itemIds, int ornaments,
                            List<String> petNames, String photoUrl, Instant createdAt,
                            LocalDate postDay, boolean late, boolean ready, boolean preorder,
                            boolean waitingForPhotos, boolean waitingForName,
                            boolean addressMissing, String address, String city,
                            LocalDate arrivalFrom, LocalDate arrivalTo,
                            BigDecimal due, boolean paymentPending) {
    }
}
