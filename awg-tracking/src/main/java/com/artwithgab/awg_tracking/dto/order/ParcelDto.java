package com.artwithgab.awg_tracking.dto.order;

/**
 * The Post parcel of one order, for the staff order page; null on the bundle when the order has no Post ornament, is
 * cancelled, was anonymized or is an unconfirmed web checkout. {@code stage}: toShip (still at home), inProgress
 * (with Austrian Post, including a returned parcel) or delivered (by Post, by hand, or closed by V30). {@code toShip} is set while it is to ship; {@code shipped} once every Post ornament left. Both are the
 * same rows the Deliveries lists show.
 */
public record ParcelDto(String stage, ShipmentsDto.ToShipRow toShip, ShipmentsDto.Row shipped) {
}
