-- Phase 4: encrypted supporting documents (envelope encryption).
-- Each file is encrypted with its own random data key (DEK, AES-256-GCM); the DEK is stored wrapped
-- (encrypted) by the master key, so rotating the master key only re-wraps DEKs, never re-encrypts files.
ALTER TABLE documents
  ADD COLUMN label        TEXT NOT NULL DEFAULT '',   -- public, creator-chosen description (no PII)
  ADD COLUMN doc_type     TEXT NOT NULL DEFAULT 'other'
    CHECK (doc_type IN ('medical', 'invoice', 'estimate', 'registration', 'photo_evidence', 'report', 'other')),
  ADD COLUMN wrapped_key  TEXT,                       -- DEK sealed with the master key ("v1:iv:tag:ct")
  ADD COLUMN key_version  INT NOT NULL DEFAULT 1;
CREATE UNIQUE INDEX idx_documents_campaign_sha ON documents(campaign_id, sha256_hex);
