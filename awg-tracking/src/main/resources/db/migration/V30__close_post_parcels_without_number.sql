-- Owner, 2026-12-19: a parcel goes to Austrian Post only with its tracking number; without one the owner delivers it
-- by hand. Parcels handed to Post without a number before that rule are closed as delivered, silently: how they ended
-- is unknown, so they get the neutral state 'closed' (staff read "Delivered"), post.at is never asked about them (no
-- number) and nobody is e-mailed. post_delivery_mailed_at marks the after-delivery e-mail as handled, so neither the
-- hourly check nor a later "delivered by hand" writes to the customer about them.
--
-- The rule is PostTrackingService's "sent without number" before this version: an active order, not anonymized, with
-- at least one Post ornament and every Post ornament handed over, no tracking number, not delivered (by Post or by
-- hand) and not coming back. Idempotent: a closed parcel has post_delivered_at set and never matches again.
-- Delivered at: the order's hand-over time, else noon of the parcel's latest Post day, else now.
-- Plain SQL that PostgreSQL and H2 both run: ShipmentApiTests runs this very file against the H2 test database.
UPDATE orders o
SET post_status_key         = 'closed',
    post_status_label       = 'Delivered',
    post_status_detail      = NULL,
    post_status_place       = NULL,
    post_owner_alert        = NULL,
    post_delivery_mailed_at = CURRENT_TIMESTAMP,
    post_status_at          = COALESCE(o.handed_over_at,
                                       (SELECT CAST(MAX(i.handoff_date) AS TIMESTAMP WITH TIME ZONE) + INTERVAL '12' HOUR
                                        FROM order_item i WHERE i.order_id = o.id AND i.delivery_kind = 'POST'),
                                       CURRENT_TIMESTAMP),
    post_delivered_at       = COALESCE(o.handed_over_at,
                                       (SELECT CAST(MAX(i.handoff_date) AS TIMESTAMP WITH TIME ZONE) + INTERVAL '12' HOUR
                                        FROM order_item i WHERE i.order_id = o.id AND i.delivery_kind = 'POST'),
                                       CURRENT_TIMESTAMP)
WHERE o.status <> 'CANCELLED'
  AND o.anonymized_at IS NULL
  AND o.tracking_number IS NULL
  AND o.post_delivered_at IS NULL
  AND o.post_off_course = FALSE
  AND EXISTS (SELECT 1 FROM order_item i WHERE i.order_id = o.id AND i.delivery_kind = 'POST')
  AND NOT EXISTS (SELECT 1 FROM order_item i
                  WHERE i.order_id = o.id AND i.delivery_kind = 'POST' AND i.handed_over = FALSE);
