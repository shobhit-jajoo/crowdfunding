-- Phase 3.5 security hardening: account lockout, MFA, step-up re-auth, tamper-evident audit log,
-- append-only money ledger, idempotency keys, donation risk flags.

-- ---------------------------------------------------------------- users: lockout + MFA
ALTER TABLE users
  ADD COLUMN failed_login_count  INT         NOT NULL DEFAULT 0,
  ADD COLUMN locked_until        TIMESTAMPTZ,
  ADD COLUMN last_login_at       TIMESTAMPTZ,
  ADD COLUMN password_changed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  ADD COLUMN mfa_enabled         BOOLEAN     NOT NULL DEFAULT FALSE,
  ADD COLUMN mfa_secret_enc      TEXT,                     -- AES-256-GCM ciphertext (never plaintext)
  ADD COLUMN mfa_pending_enc     TEXT,                     -- secret being enrolled, not yet confirmed
  ADD COLUMN mfa_recovery_hashes TEXT[]      NOT NULL DEFAULT '{}', -- SHA-256 of one-time recovery codes
  ADD COLUMN mfa_last_step       BIGINT;                   -- last accepted TOTP time-step (replay guard)

-- ---------------------------------------------------------------- sessions: step-up auth
ALTER TABLE sessions
  ADD COLUMN reauth_at TIMESTAMPTZ;                        -- last successful re-authentication

-- ---------------------------------------------------------------- hash-chain helper
-- sha256() is built into PostgreSQL 11+; no extension needed.
CREATE OR REPLACE FUNCTION ft_chain_hash(prev TEXT, payload TEXT) RETURNS TEXT
  LANGUAGE sql IMMUTABLE AS $$ SELECT encode(sha256(convert_to(prev || '|' || payload, 'UTF8')), 'hex') $$;

CREATE OR REPLACE FUNCTION ft_reject_mutation() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is append-only: % is not allowed', TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'insufficient_privilege';
END $$;

-- ---------------------------------------------------------------- audit_log: hash-chained, append-only
ALTER TABLE audit_log
  ADD COLUMN seq        BIGSERIAL,
  ADD COLUMN prev_hash  CHAR(64),
  ADD COLUMN entry_hash CHAR(64);
CREATE UNIQUE INDEX idx_audit_seq ON audit_log(seq);
CREATE INDEX idx_audit_action ON audit_log(action, created_at);

CREATE OR REPLACE FUNCTION ft_audit_payload(a audit_log) RETURNS TEXT LANGUAGE sql IMMUTABLE AS $$
  SELECT concat_ws('|', a.seq::text, coalesce(a.actor_id::text, ''), a.action,
                   coalesce(a.entity_type, ''), coalesce(a.entity_id::text, ''),
                   coalesce(a.metadata::text, ''), coalesce(host(a.ip_address), ''),
                   to_char(a.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US'))
$$;

CREATE OR REPLACE FUNCTION ft_audit_chain() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE last TEXT;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('ft_audit_chain'));  -- serialise appends (held to commit)
  NEW.seq := nextval(pg_get_serial_sequence('audit_log', 'seq')); -- seq order == chain order
  SELECT entry_hash INTO last FROM audit_log ORDER BY seq DESC LIMIT 1;
  NEW.prev_hash  := coalesce(last, repeat('0', 64));
  NEW.entry_hash := ft_chain_hash(NEW.prev_hash, ft_audit_payload(NEW));
  RETURN NEW;
END $$;

CREATE TRIGGER trg_audit_chain BEFORE INSERT ON audit_log FOR EACH ROW EXECUTE FUNCTION ft_audit_chain();
CREATE TRIGGER trg_audit_no_update BEFORE UPDATE OR DELETE ON audit_log FOR EACH ROW EXECUTE FUNCTION ft_reject_mutation();
CREATE TRIGGER trg_audit_no_truncate BEFORE TRUNCATE ON audit_log FOR EACH STATEMENT EXECUTE FUNCTION ft_reject_mutation();

-- ---------------------------------------------------------------- ledger: append-only money movements
CREATE TABLE ledger_entries (
  seq          BIGSERIAL PRIMARY KEY,
  entry_type   TEXT        NOT NULL CHECK (entry_type IN ('donation_captured', 'donation_refunded')),
  campaign_id  UUID        NOT NULL REFERENCES campaigns(id) ON DELETE RESTRICT,
  donation_id  UUID        NOT NULL REFERENCES donations(id) ON DELETE RESTRICT,
  amount       BIGINT      NOT NULL,   -- paise; positive = money in, negative = money out
  currency     TEXT        NOT NULL DEFAULT 'INR',
  provider_ref TEXT,                   -- e.g. Razorpay payment id
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  prev_hash    CHAR(64)    NOT NULL,
  entry_hash   CHAR(64)    NOT NULL,
  UNIQUE (donation_id, entry_type)     -- a donation can be captured (or refunded) once
);
CREATE INDEX idx_ledger_campaign ON ledger_entries(campaign_id);

CREATE OR REPLACE FUNCTION ft_ledger_payload(l ledger_entries) RETURNS TEXT LANGUAGE sql IMMUTABLE AS $$
  SELECT concat_ws('|', l.seq::text, l.entry_type, l.campaign_id::text, l.donation_id::text,
                   l.amount::text, l.currency, coalesce(l.provider_ref, ''),
                   to_char(l.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US'))
$$;

CREATE OR REPLACE FUNCTION ft_ledger_chain() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE last TEXT;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('ft_ledger_chain'));
  NEW.seq := nextval(pg_get_serial_sequence('ledger_entries', 'seq'));
  SELECT entry_hash INTO last FROM ledger_entries ORDER BY seq DESC LIMIT 1;
  NEW.prev_hash  := coalesce(last, repeat('0', 64));
  NEW.entry_hash := ft_chain_hash(NEW.prev_hash, ft_ledger_payload(NEW));
  RETURN NEW;
END $$;

CREATE TRIGGER trg_ledger_chain BEFORE INSERT ON ledger_entries FOR EACH ROW EXECUTE FUNCTION ft_ledger_chain();
CREATE TRIGGER trg_ledger_no_update BEFORE UPDATE OR DELETE ON ledger_entries FOR EACH ROW EXECUTE FUNCTION ft_reject_mutation();
CREATE TRIGGER trg_ledger_no_truncate BEFORE TRUNCATE ON ledger_entries FOR EACH STATEMENT EXECUTE FUNCTION ft_reject_mutation();

-- ---------------------------------------------------------------- idempotency keys
CREATE TABLE idempotency_keys (
  scope         TEXT        NOT NULL,   -- user id, or 'ip:<addr>' for guests
  key           TEXT        NOT NULL,
  request_hash  CHAR(64)    NOT NULL,   -- same key + different body => 422
  status_code   INT,
  response      JSONB,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (scope, key)
);
CREATE INDEX idx_idem_created ON idempotency_keys(created_at);

-- ---------------------------------------------------------------- donation risk flags (fraud review)
ALTER TABLE donations ADD COLUMN risk_flags TEXT[] NOT NULL DEFAULT '{}';
CREATE INDEX idx_donations_risk ON donations USING gin(risk_flags);
