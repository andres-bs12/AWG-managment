-- Pre-order after the season (owner, 2026-12-14). Staff set the day painting starts again; once the season has no
-- room left (or is over) the web shop takes pre-orders painted from that day on and sent by Post. NULL = none.
ALTER TABLE price_setting ADD COLUMN preorder_paint_from DATE;
-- Staff start the pre-orders now instead of waiting for the season to fill up or end.
ALTER TABLE price_setting ADD COLUMN preorder_now BOOLEAN NOT NULL DEFAULT FALSE;
-- A web order taken as a pre-order: the customer is told the month it ships, not a delivery date.
ALTER TABLE orders ADD COLUMN preorder BOOLEAN NOT NULL DEFAULT FALSE;
