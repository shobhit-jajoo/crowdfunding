-- Google sign-in (via Firebase Authentication).
-- Accounts created with Google have no password until the user sets one.
ALTER TABLE users ALTER COLUMN password_hash DROP NOT NULL;
ALTER TABLE users
  ADD COLUMN google_sub        TEXT,          -- Firebase uid for the Google identity (stable per user+project)
  ADD COLUMN email_verified_at TIMESTAMPTZ;   -- set when an identity provider vouches for the email
CREATE UNIQUE INDEX idx_users_google_sub ON users(google_sub) WHERE google_sub IS NOT NULL;
