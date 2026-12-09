-- Phase 6 + 7: milestone review, two-person fund releases, background anchor retries.

-- ---------------------------------------------------------------- milestones: review workflow
ALTER TABLE milestones
  ADD COLUMN evidence_note    TEXT,                                  -- creator's summary when submitting
  ADD COLUMN submission_count INT  NOT NULL DEFAULT 0,               -- 1 for the first submission, +1 per resubmission
  ADD COLUMN reviewed_by      UUID REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN review_comment   TEXT;

-- A rejected milestone may be resubmitted; the decision is anchored either way.
ALTER TYPE chain_record_type ADD VALUE IF NOT EXISTS 'milestone_rejected';

-- ---------------------------------------------------------------- fund releases (maker-checker)
-- Funds are paid out through the normal banking / payout rails OUTSIDE FundTrace. A release row only
-- records that a payout was made (reference, amount) and that two different administrators agreed.
-- No bank account details are stored — only the payout reference (e.g. UTR).
CREATE TYPE release_status AS ENUM ('requested', 'confirmed', 'cancelled');

CREATE TABLE fund_releases (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign_id   UUID NOT NULL REFERENCES campaigns(id) ON DELETE RESTRICT,
  milestone_id  UUID NOT NULL REFERENCES milestones(id) ON DELETE RESTRICT,
  amount        BIGINT NOT NULL CHECK (amount > 0),                -- paise
  method        TEXT   NOT NULL CHECK (method IN ('bank_transfer', 'upi', 'payout_api')),
  reference     TEXT   NOT NULL CHECK (char_length(reference) BETWEEN 6 AND 64),
  status        release_status NOT NULL DEFAULT 'requested',
  requested_by  UUID NOT NULL REFERENCES users(id),
  requested_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  confirmed_by  UUID REFERENCES users(id),
  confirmed_at  TIMESTAMPTZ,
  cancelled_by  UUID REFERENCES users(id),
  cancelled_at  TIMESTAMPTZ,
  -- maker-checker: the person who records a payout can never be the one who confirms it
  CONSTRAINT release_two_person CHECK (confirmed_by IS NULL OR confirmed_by <> requested_by)
);
-- at most one live (requested/confirmed) release per milestone
CREATE UNIQUE INDEX idx_release_one_live ON fund_releases(milestone_id) WHERE status <> 'cancelled';
CREATE INDEX idx_release_campaign ON fund_releases(campaign_id);

-- Once confirmed or cancelled, a release is evidence: no edits, no deletes.
CREATE OR REPLACE FUNCTION ft_release_guard() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'fund_releases rows cannot be deleted' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD.status <> 'requested' THEN
    RAISE EXCEPTION 'fund release % is % and can no longer change', OLD.id, OLD.status USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW.amount <> OLD.amount OR NEW.reference <> OLD.reference OR NEW.method <> OLD.method
     OR NEW.milestone_id <> OLD.milestone_id OR NEW.requested_by <> OLD.requested_by THEN
    RAISE EXCEPTION 'fund release details are immutable; cancel and request again' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_release_guard BEFORE UPDATE OR DELETE ON fund_releases FOR EACH ROW EXECUTE FUNCTION ft_release_guard();

-- ---------------------------------------------------------------- blockchain_records: links + retry bookkeeping
ALTER TABLE blockchain_records
  ADD COLUMN release_id      UUID REFERENCES fund_releases(id) ON DELETE SET NULL,
  ADD COLUMN anchor_args     JSONB,                                -- non-sensitive args needed to (re)submit
  ADD COLUMN attempts        INT NOT NULL DEFAULT 0,
  ADD COLUMN next_attempt_at TIMESTAMPTZ;
CREATE INDEX idx_chain_retry ON blockchain_records(next_attempt_at) WHERE commit_status <> 'committed';
CREATE INDEX idx_chain_milestone ON blockchain_records(milestone_id);

-- ---------------------------------------------------------------- ledger: money OUT (fund releases)
-- A confirmed release writes a negative ledger entry in the same transaction. release_id is appended to
-- the hashed payload; concat_ws skips NULLs, so every existing entry (release_id NULL) keeps its hash.
ALTER TABLE ledger_entries ALTER COLUMN donation_id DROP NOT NULL;
ALTER TABLE ledger_entries ADD COLUMN release_id UUID UNIQUE REFERENCES fund_releases(id) ON DELETE RESTRICT;
ALTER TABLE ledger_entries DROP CONSTRAINT ledger_entries_entry_type_check;
ALTER TABLE ledger_entries ADD CONSTRAINT ledger_entries_entry_type_check
  CHECK (entry_type IN ('donation_captured', 'donation_refunded', 'funds_released'));
ALTER TABLE ledger_entries ADD CONSTRAINT ledger_entries_subject_check CHECK (
  (entry_type = 'funds_released' AND release_id IS NOT NULL AND donation_id IS NULL AND amount < 0)
  OR (entry_type <> 'funds_released' AND donation_id IS NOT NULL AND release_id IS NULL));

CREATE OR REPLACE FUNCTION ft_ledger_payload(l ledger_entries) RETURNS TEXT LANGUAGE sql IMMUTABLE AS $$
  SELECT concat_ws('|', l.seq::text, l.entry_type, l.campaign_id::text, l.donation_id::text,
                   l.amount::text, l.currency, coalesce(l.provider_ref, ''),
                   to_char(l.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US'),
                   l.release_id::text)
$$;
