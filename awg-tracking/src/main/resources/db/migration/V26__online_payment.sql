-- Send link (owner, 2026-12-10): a customer who orders by WhatsApp pays a stall sale online with Stripe.
-- Staff asks for the full balance or a deposit; until it is paid the order is held (no painting).
ALTER TABLE orders ADD COLUMN online_payment_mode VARCHAR(16);
ALTER TABLE orders ADD COLUMN online_payment_deposit NUMERIC(10, 2);
ALTER TABLE orders ADD COLUMN online_payment_requested_at TIMESTAMP WITH TIME ZONE;
-- The customer already had the order confirmation when the payment was requested: the payment e-mail follows.
ALTER TABLE orders ADD COLUMN online_payment_after_confirmation BOOLEAN NOT NULL DEFAULT FALSE;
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
    status VARCHAR(16) NOT NULL CHECK (status IN ('OPEN', 'PAID', 'EXPIRED', 'REVIEW')),
    created_at TIMESTAMP WITH TIME ZONE NOT NULL,
    expires_at TIMESTAMP WITH TIME ZONE NOT NULL,
    paid_at TIMESTAMP WITH TIME ZONE
);
CREATE INDEX online_payment_order_idx ON online_payment (order_id);
CREATE INDEX online_payment_status_idx ON online_payment (status, expires_at);
