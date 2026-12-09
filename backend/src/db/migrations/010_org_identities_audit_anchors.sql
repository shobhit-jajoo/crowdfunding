-- Phase 5: three-organization network.
-- 1) Record WHICH organization signed each on-chain record (PlatformMSP / VerificationMSP / AuditorMSP).
-- 2) Audit-log head anchors: the Independent Auditor org periodically commits the head hash of the
--    hash-chained audit_log to Fabric, making every earlier entry externally tamper-evident.

ALTER TABLE blockchain_records ADD COLUMN fabric_msp_id TEXT;
ALTER TABLE merkle_batches     ADD COLUMN fabric_msp_id TEXT;

CREATE TABLE audit_anchors (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  stream_id     CHAR(64)    NOT NULL,             -- genesis entry_hash of the audit chain being anchored
  seq           BIGINT      NOT NULL CHECK (seq > 0),
  head_hash     CHAR(64)    NOT NULL,             -- audit_log.entry_hash at seq
  commit_status chain_commit_status NOT NULL DEFAULT 'pending',
  fabric_tx_id  TEXT,
  block_number  BIGINT,
  fabric_msp_id TEXT,
  committed_at  TIMESTAMPTZ,
  error         TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (stream_id, seq)
);
CREATE INDEX idx_audit_anchors_status ON audit_anchors(commit_status);

-- Anchors are evidence: rows may progress status, but never be deleted, re-pointed or truncated.
CREATE OR REPLACE FUNCTION ft_audit_anchor_guard() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.stream_id <> OLD.stream_id OR NEW.seq <> OLD.seq OR NEW.head_hash <> OLD.head_hash THEN
    RAISE EXCEPTION 'audit_anchors: stream_id, seq and head_hash are immutable' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_audit_anchor_guard BEFORE UPDATE ON audit_anchors FOR EACH ROW EXECUTE FUNCTION ft_audit_anchor_guard();
CREATE TRIGGER trg_audit_anchor_no_delete BEFORE DELETE ON audit_anchors FOR EACH ROW EXECUTE FUNCTION ft_reject_mutation();
CREATE TRIGGER trg_audit_anchor_no_truncate BEFORE TRUNCATE ON audit_anchors FOR EACH STATEMENT EXECUTE FUNCTION ft_reject_mutation();
