-- Phase 4: Merkle batching of donation proofs. One on-chain transaction commits many donations;
-- each donation keeps an inclusion proof against the anchored root.
CREATE TABLE merkle_batches (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  root          CHAR(64)    NOT NULL UNIQUE,
  leaf_count    INT         NOT NULL CHECK (leaf_count > 0),
  scheme        TEXT        NOT NULL DEFAULT 'sha256:leaf00:node01:promote-odd',
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  commit_status chain_commit_status NOT NULL DEFAULT 'pending',
  fabric_tx_id  TEXT,
  block_number  BIGINT,
  committed_at  TIMESTAMPTZ,
  error         TEXT
);

CREATE TABLE merkle_leaves (
  batch_id     UUID     NOT NULL REFERENCES merkle_batches(id) ON DELETE RESTRICT,
  leaf_index   INT      NOT NULL,
  donation_id  UUID     NOT NULL UNIQUE REFERENCES donations(id) ON DELETE RESTRICT, -- a donation is batched once
  leaf_hash    CHAR(64) NOT NULL,                                                     -- its donation_proof SHA-256
  PRIMARY KEY (batch_id, leaf_index)
);

-- Batches are evidence: never edited or deleted (status columns of merkle_batches may still progress).
CREATE TRIGGER trg_merkle_leaves_no_update BEFORE UPDATE OR DELETE ON merkle_leaves FOR EACH ROW EXECUTE FUNCTION ft_reject_mutation();
CREATE TRIGGER trg_merkle_leaves_no_truncate BEFORE TRUNCATE ON merkle_leaves FOR EACH STATEMENT EXECUTE FUNCTION ft_reject_mutation();
