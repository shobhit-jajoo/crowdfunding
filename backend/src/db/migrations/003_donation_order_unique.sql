-- One donation row per Razorpay order: capture looks donations up (and row-locks them) by order id,
-- so the order id must be unique. Partial index: rows without an order id are unaffected.
CREATE UNIQUE INDEX idx_donations_order ON donations(provider_order_id) WHERE provider_order_id IS NOT NULL;
