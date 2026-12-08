-- Razorpay webhook replay/duplicate protection + audit trail of every signed event received.
-- event_id comes from the X-Razorpay-Event-Id header (unique per event, constant across retries).
CREATE TABLE webhook_events (
  event_id       TEXT PRIMARY KEY,
  provider       TEXT NOT NULL DEFAULT 'razorpay',
  event_type     TEXT NOT NULL,
  payload_sha256 CHAR(64) NOT NULL,           -- hash of the raw body (body itself not stored: minimise PII)
  result         TEXT,                        -- handled | unknown_order | amount_mismatch | ...
  received_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_webhook_events_received ON webhook_events(received_at);
