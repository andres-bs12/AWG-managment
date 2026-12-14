-- Pre-order mode of the web shop (owner, 2026-12-14): when set, the season is sold out and web orders are
-- painted from this day on and sent by Post. NULL = normal season.
ALTER TABLE price_setting ADD COLUMN preorder_paint_from DATE;
