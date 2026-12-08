-- FundTrace initial schema (Phase 1 database design).
-- PostgreSQL 18. gen_random_uuid() is built in. Monetary amounts are stored in paise
-- (integer, INR * 100) to avoid floating-point errors.

-- ============================ enums ============================
CREATE TYPE user_role        AS ENUM ('contributor', 'campaign_creator', 'administrator', 'auditor');
CREATE TYPE campaign_category AS ENUM ('medical', 'education', 'social', 'startup', 'environment', 'community');
CREATE TYPE campaign_status  AS ENUM ('draft', 'pending_approval', 'approved', 'rejected', 'active', 'completed', 'cancelled');
CREATE TYPE donation_status  AS ENUM ('created', 'authorized', 'captured', 'failed', 'refunded');
CREATE TYPE milestone_status AS ENUM ('planned', 'submitted', 'under_review', 'approved', 'rejected', 'released');
CREATE TYPE vote_choice      AS ENUM ('approve', 'reject');
-- Kinds of events we anchor on the blockchain (hash + metadata only, never private data).
CREATE TYPE chain_record_type AS ENUM (
  'campaign_registered', 'campaign_approved', 'donation_proof',
  'milestone_submitted', 'milestone_approved', 'fund_transfer_ref', 'campaign_completed', 'document_hash'
);
CREATE TYPE chain_commit_status AS ENUM ('pending', 'committed', 'failed');

-- ============================ users ============================
CREATE TABLE users (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email          TEXT        NOT NULL,                  -- case-insensitive uniqueness via index below
  full_name      TEXT        NOT NULL,
  password_hash  TEXT        NOT NULL,                  -- bcrypt; never the plaintext
  role           user_role   NOT NULL DEFAULT 'contributor',
  is_active       BOOLEAN    NOT NULL DEFAULT TRUE,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX idx_users_email_lower ON users (lower(email));

-- ============================ campaigns ============================
CREATE TABLE campaigns (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  creator_id       UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  title            TEXT NOT NULL,
  slug             TEXT UNIQUE,
  summary          TEXT,
  description      TEXT,
  category         campaign_category NOT NULL,
  goal_amount      BIGINT NOT NULL CHECK (goal_amount > 0),   -- paise
  raised_amount    BIGINT NOT NULL DEFAULT 0 CHECK (raised_amount >= 0),
  cover_image_url  TEXT,
  status           campaign_status NOT NULL DEFAULT 'draft',
  deadline         DATE,
  approved_by      UUID REFERENCES users(id) ON DELETE SET NULL,
  approved_at      TIMESTAMPTZ,
  rejection_reason TEXT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_campaigns_status   ON campaigns(status);
CREATE INDEX idx_campaigns_category ON campaigns(category);
CREATE INDEX idx_campaigns_creator  ON campaigns(creator_id);

-- ============================ documents (off-chain file, on-chain hash) ============================
-- The actual file lives off-chain (filesystem/object store). We keep its SHA-256 and, when the file
-- is sensitive, AES-256-GCM parameters. The hash is what gets anchored on the blockchain.
CREATE TABLE documents (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign_id    UUID REFERENCES campaigns(id) ON DELETE CASCADE,
  milestone_id   UUID,                                  -- FK added after milestones table
  uploaded_by    UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  original_name  TEXT NOT NULL,
  mime_type      TEXT,
  size_bytes     BIGINT CHECK (size_bytes >= 0),
  storage_key    TEXT NOT NULL,                         -- where the (possibly encrypted) blob is stored
  sha256_hex     CHAR(64) NOT NULL,                     -- integrity hash of the ORIGINAL plaintext
  is_encrypted   BOOLEAN NOT NULL DEFAULT FALSE,
  enc_iv_hex     TEXT,                                  -- AES-256-GCM IV (nonce), if encrypted
  enc_tag_hex    TEXT,                                  -- AES-256-GCM auth tag, if encrypted
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_documents_campaign ON documents(campaign_id);
CREATE INDEX idx_documents_sha256   ON documents(sha256_hex);

-- ============================ donations ============================
-- Payments go through the provider sandbox. We NEVER trust the frontend; status advances only via
-- server-side verification / signed webhooks. Provider payment id is UNIQUE to prevent double-processing.
CREATE TABLE donations (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign_id          UUID NOT NULL REFERENCES campaigns(id) ON DELETE RESTRICT,
  donor_id             UUID REFERENCES users(id) ON DELETE SET NULL,   -- null = guest donation
  amount               BIGINT NOT NULL CHECK (amount > 0),             -- paise
  currency             TEXT NOT NULL DEFAULT 'INR',
  status               donation_status NOT NULL DEFAULT 'created',
  provider             TEXT NOT NULL DEFAULT 'razorpay',
  provider_order_id    TEXT,
  provider_payment_id  TEXT UNIQUE,                                     -- dedup guard
  provider_signature   TEXT,
  is_anonymous         BOOLEAN NOT NULL DEFAULT FALSE,
  message              TEXT,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  captured_at          TIMESTAMPTZ
);
CREATE INDEX idx_donations_campaign ON donations(campaign_id);
CREATE INDEX idx_donations_donor    ON donations(donor_id);
CREATE INDEX idx_donations_status   ON donations(status);

-- ============================ milestones ============================
CREATE TABLE milestones (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign_id    UUID NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  seq            INTEGER NOT NULL CHECK (seq > 0),       -- ordering within a campaign
  title          TEXT NOT NULL,
  description    TEXT,
  target_amount  BIGINT NOT NULL CHECK (target_amount > 0),  -- paise
  status         milestone_status NOT NULL DEFAULT 'planned',
  submitted_at   TIMESTAMPTZ,
  decided_at     TIMESTAMPTZ,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (campaign_id, seq)
);
CREATE INDEX idx_milestones_campaign ON milestones(campaign_id);

-- deferred FK: documents.milestone_id -> milestones.id
ALTER TABLE documents
  ADD CONSTRAINT fk_documents_milestone
  FOREIGN KEY (milestone_id) REFERENCES milestones(id) ON DELETE CASCADE;

-- ============================ milestone votes/approvals ============================
CREATE TABLE milestone_votes (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  milestone_id  UUID NOT NULL REFERENCES milestones(id) ON DELETE CASCADE,
  voter_id      UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  choice        vote_choice NOT NULL,
  comment       TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (milestone_id, voter_id)                        -- one vote per reviewer per milestone
);
CREATE INDEX idx_votes_milestone ON milestone_votes(milestone_id);

-- ============================ blockchain record anchors ============================
-- One row per event we commit to Hyperledger Fabric. Stores the payload HASH + the Fabric tx id /
-- block number returned on commit. This links an off-chain row to its on-chain, tamper-evident proof.
CREATE TABLE blockchain_records (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  record_type    chain_record_type NOT NULL,
  campaign_id    UUID REFERENCES campaigns(id) ON DELETE SET NULL,
  donation_id    UUID REFERENCES donations(id) ON DELETE SET NULL,
  milestone_id   UUID REFERENCES milestones(id) ON DELETE SET NULL,
  document_id    UUID REFERENCES documents(id) ON DELETE SET NULL,
  payload_sha256 CHAR(64) NOT NULL,                      -- SHA-256 of the canonical JSON committed
  fabric_tx_id   TEXT,                                   -- Fabric transaction id
  fabric_channel TEXT,
  fabric_chaincode TEXT,
  block_number   BIGINT,
  commit_status  chain_commit_status NOT NULL DEFAULT 'pending',
  committed_at   TIMESTAMPTZ,
  error          TEXT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_chain_type      ON blockchain_records(record_type);
CREATE INDEX idx_chain_campaign  ON blockchain_records(campaign_id);
CREATE INDEX idx_chain_txid      ON blockchain_records(fabric_tx_id);
CREATE INDEX idx_chain_status    ON blockchain_records(commit_status);

-- ============================ audit log ============================
CREATE TABLE audit_log (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id    UUID REFERENCES users(id) ON DELETE SET NULL,
  action      TEXT NOT NULL,                             -- e.g. 'campaign.approve'
  entity_type TEXT,
  entity_id   UUID,
  metadata    JSONB,
  ip_address  INET,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_audit_actor  ON audit_log(actor_id);
CREATE INDEX idx_audit_entity ON audit_log(entity_type, entity_id);

-- updated_at maintenance
CREATE OR REPLACE FUNCTION set_updated_at() RETURNS TRIGGER AS $$
BEGIN NEW.updated_at = now(); RETURN NEW; END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_users_updated      BEFORE UPDATE ON users      FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER trg_campaigns_updated  BEFORE UPDATE ON campaigns  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER trg_milestones_updated BEFORE UPDATE ON milestones FOR EACH ROW EXECUTE FUNCTION set_updated_at();
