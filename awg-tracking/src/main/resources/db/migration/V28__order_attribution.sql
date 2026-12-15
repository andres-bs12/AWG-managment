-- Where a web order came from (owner, 2026-12-15): the UTM tags of the link the customer arrived with, the host of
-- the site that sent them and the first page they opened. No personal data and no cookies: the shop keeps the
-- values in memory for the visit and sends them with the checkout. All NULL for stall sales and older orders.
ALTER TABLE orders ADD COLUMN utm_source VARCHAR(100);
ALTER TABLE orders ADD COLUMN utm_medium VARCHAR(100);
ALTER TABLE orders ADD COLUMN utm_campaign VARCHAR(100);
ALTER TABLE orders ADD COLUMN utm_content VARCHAR(100);
ALTER TABLE orders ADD COLUMN utm_term VARCHAR(100);
ALTER TABLE orders ADD COLUMN referrer_host VARCHAR(255);
ALTER TABLE orders ADD COLUMN landing_path VARCHAR(200);
