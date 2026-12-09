-- Passkeys (WebAuthn) and email verification.

-- One row per registered passkey. Only the PUBLIC key is stored; the private key never leaves the device.
CREATE TABLE webauthn_credentials (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id        UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  credential_id  TEXT NOT NULL UNIQUE,              -- base64url, chosen by the authenticator
  public_key     BYTEA NOT NULL,                    -- COSE public key
  counter        BIGINT NOT NULL DEFAULT 0,         -- signature counter (clone detection when the device keeps one)
  transports     TEXT[] NOT NULL DEFAULT '{}',
  device_type    TEXT,                              -- singleDevice | multiDevice (synced passkey)
  backed_up      BOOLEAN NOT NULL DEFAULT FALSE,
  aaguid         TEXT,
  name           TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 60),
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_used_at   TIMESTAMPTZ
);
CREATE INDEX idx_webauthn_user ON webauthn_credentials(user_id);

-- Server-side, single-use, short-lived challenges (never trusted from the client).
CREATE TABLE webauthn_challenges (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     UUID REFERENCES users(id) ON DELETE CASCADE,   -- NULL for username-less sign-in
  purpose     TEXT NOT NULL CHECK (purpose IN ('register', 'login', 'reauth')),
  challenge   TEXT NOT NULL,
  expires_at  TIMESTAMPTZ NOT NULL,
  used_at     TIMESTAMPTZ,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_webauthn_challenges_expiry ON webauthn_challenges(expires_at);

-- Email verification tokens: only a SHA-256 hash is stored; single-use; bound to the address being verified.
CREATE TABLE email_tokens (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  purpose     TEXT NOT NULL CHECK (purpose IN ('verify_email')),
  token_hash  CHAR(64) NOT NULL UNIQUE,
  email       TEXT NOT NULL,
  expires_at  TIMESTAMPTZ NOT NULL,
  used_at     TIMESTAMPTZ,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_email_tokens_user ON email_tokens(user_id, created_at DESC);
