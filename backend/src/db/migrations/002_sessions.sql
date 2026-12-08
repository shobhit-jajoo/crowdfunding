-- Session store for refresh-token auth (idle logout, hard cap, single active session).
-- Only the SHA-256 hash of the refresh token is stored, never the token itself.

CREATE TABLE sessions (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id             UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  refresh_hash        TEXT NOT NULL,                 -- sha256 hex of the current (rotated) refresh token
  user_agent          TEXT,
  ip_address          INET,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_used_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  absolute_expires_at TIMESTAMPTZ NOT NULL,          -- hard cap, regardless of activity
  revoked_at          TIMESTAMPTZ
);
CREATE INDEX idx_sessions_user    ON sessions(user_id);
CREATE UNIQUE INDEX idx_sessions_refresh ON sessions(refresh_hash);
