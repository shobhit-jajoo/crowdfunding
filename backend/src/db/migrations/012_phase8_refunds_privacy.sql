-- Phase 8: security-review fixes, refunds, account deletion (privacy).

-- ---------------------------------------------------------------- review finding P8-1
-- One real bank/UPI transfer must not be claimed as the payout of two milestones (or campaigns).
-- A payout reference (e.g. a UTR) can back at most one live release, case-insensitively.
CREATE UNIQUE INDEX idx_release_reference_once ON fund_releases (lower(reference)) WHERE status <> 'cancelled';

-- ---------------------------------------------------------------- refunds
-- A refund returns a captured donation to the donor's original payment method through Razorpay.
-- The provider refund id is unique (a refund is recorded once); the ledger gets a negative
-- 'donation_refunded' entry in the same transaction (ledger_entries already allows that type).
ALTER TABLE donations
  ADD COLUMN refund_provider_id TEXT UNIQUE,
  ADD COLUMN refund_reason      TEXT CHECK (refund_reason IS NULL OR char_length(refund_reason) BETWEEN 5 AND 500),
  ADD COLUMN refunded_by        UUID REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN refunded_at        TIMESTAMPTZ;

-- ---------------------------------------------------------------- account deletion
-- Deletion anonymises the account (financial and audit records must be kept); deleted_at marks it.
ALTER TABLE users ADD COLUMN deleted_at TIMESTAMPTZ;
