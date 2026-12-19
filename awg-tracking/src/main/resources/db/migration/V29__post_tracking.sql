-- Post parcel status read from post.at's public tracking (owner, 2026-12-18): the server checks each parcel that left
-- with a tracking number every hour of the day, so staff see "on the way", "at the post office" and "delivered" in one
-- list, the customer is told what matters (at the post office, delivered) and the owner when a parcel needs him.
-- The place is a post office or depot ("PLZ 1210"), never the customer's address; all of it is erased with the
-- tracking number by the data retention.
ALTER TABLE orders ADD COLUMN post_status_key VARCHAR(40);
ALTER TABLE orders ADD COLUMN post_status_label VARCHAR(80);
ALTER TABLE orders ADD COLUMN post_status_detail VARCHAR(200);
ALTER TABLE orders ADD COLUMN post_status_place VARCHAR(120);
ALTER TABLE orders ADD COLUMN post_status_at TIMESTAMP WITH TIME ZONE;
ALTER TABLE orders ADD COLUMN post_checked_at TIMESTAMP WITH TIME ZONE;
ALTER TABLE orders ADD COLUMN post_delivered_at TIMESTAMP WITH TIME ZONE;
-- A parcel post.at showed coming back, or in a state the app does not know: the customer gets no parcel e-mail.
ALTER TABLE orders ADD COLUMN post_off_course BOOLEAN NOT NULL DEFAULT FALSE;
-- The last reason the owner was alerted about beyond a change of state (no movement, still uncollected).
ALTER TABLE orders ADD COLUMN post_owner_alert VARCHAR(40);
-- Parcel e-mails to the customer are sent once per tracking number: the number the customer was last told, and
-- when the "waits at the post office" and the after-delivery e-mails went out for it.
ALTER TABLE orders ADD COLUMN post_mail_number VARCHAR(40);
ALTER TABLE orders ADD COLUMN post_pickup_mailed_at TIMESTAMP WITH TIME ZONE;
ALTER TABLE orders ADD COLUMN post_delivery_mailed_at TIMESTAMP WITH TIME ZONE;
-- A staff note on the parcel for anything special ("the neighbour took it"); erased by the data retention.
ALTER TABLE orders ADD COLUMN post_note VARCHAR(300);
-- Numbers saved before this version travelled in the "on its way" e-mail: they are not sent again.
UPDATE orders SET post_mail_number = tracking_number WHERE tracking_number IS NOT NULL;
