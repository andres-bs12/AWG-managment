-- Send link (owner, 2026-12-10): a customer who orders by WhatsApp pays a stall sale online with Stripe.
-- Staff asks for the full balance or a deposit; until it is paid the order is held (no painting).
ALTER TABLE orders ADD COLUMN online_payment_mode VARCHAR(16);
ALTER TABLE orders ADD COLUMN online_payment_deposit NUMERIC(10, 2);
ALTER TABLE orders ADD COLUMN online_payment_requested_at TIMESTAMP WITH TIME ZONE;
-- The customer got the order confirmation e-mail (at most one per order). Older orders: any order with a customer
-- e-mail or a completed form is taken as confirmed, so a later online payment sends the payment e-mail instead.
ALTER TABLE orders ADD COLUMN confirmation_sent BOOLEAN NOT NULL DEFAULT FALSE;
UPDATE orders SET confirmation_sent = TRUE
 WHERE form_submitted = TRUE OR customer_id IN (SELECT id FROM customer WHERE TRIM(email) <> '');
-- Staff ticked "No e-mail" / "No phone" (elderly customers without one): the details count as complete without it.
ALTER TABLE customer ADD COLUMN no_email BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE customer ADD COLUMN no_phone BOOLEAN NOT NULL DEFAULT FALSE;
-- A paid online payment staff must check in Stripe (paid twice, unexpected amount, cancelled order).
ALTER TABLE orders ADD COLUMN online_payment_review BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE orders ADD CONSTRAINT orders_online_payment_mode_check CHECK (online_payment_mode IN ('FULL', 'DEPOSIT'));
ALTER TABLE orders ADD CONSTRAINT orders_online_payment_deposit_check CHECK (online_payment_deposit IS NULL OR online_payment_deposit > 0);

-- One row per Stripe Checkout Session opened for a requested payment (a session lives one hour).
CREATE TABLE online_payment (
    id UUID PRIMARY KEY,
    order_id UUID NOT NULL REFERENCES orders (id) ON DELETE CASCADE,
    stripe_session_id VARCHAR(255) NOT NULL UNIQUE,
    checkout_url VARCHAR(2000) NOT NULL,
    amount NUMERIC(10, 2) NOT NULL CHECK (amount > 0),
    -- PROCESSING: completed with a delayed method (e.g. SEPA); the money arrives with async_payment_succeeded.
    status VARCHAR(16) NOT NULL CHECK (status IN ('OPEN', 'PROCESSING', 'PAID', 'EXPIRED', 'REVIEW')),
    created_at TIMESTAMP WITH TIME ZONE NOT NULL,
    expires_at TIMESTAMP WITH TIME ZONE NOT NULL,
    paid_at TIMESTAMP WITH TIME ZONE
);
CREATE INDEX online_payment_order_idx ON online_payment (order_id);
CREATE INDEX online_payment_status_idx ON online_payment (status, expires_at);
