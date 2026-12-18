-- Post parcel status read from post.at's public tracking (owner, 2026-12-18): the server checks each parcel that left
-- with a tracking number a few times a day, so staff see "on the way", "ready for pick-up" and "delivered" in one list
-- and the owner gets an e-mail when a parcel changes. The place is a post office or depot ("PLZ 1210"), never the
-- customer's address; it is erased with the tracking number by the data retention.
ALTER TABLE orders ADD COLUMN post_status_key VARCHAR(40);
ALTER TABLE orders ADD COLUMN post_status_label VARCHAR(80);
ALTER TABLE orders ADD COLUMN post_status_place VARCHAR(120);
ALTER TABLE orders ADD COLUMN post_status_at TIMESTAMP WITH TIME ZONE;
ALTER TABLE orders ADD COLUMN post_checked_at TIMESTAMP WITH TIME ZONE;
ALTER TABLE orders ADD COLUMN post_delivered_at TIMESTAMP WITH TIME ZONE;
