-- Campaign images. Files live in object storage (local disk in dev, S3/R2 behind a CDN in prod);
-- this table stores only keys + metadata. Each upload is re-encoded to WebP in 3 widths.
CREATE TABLE campaign_images (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign_id  UUID        NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  uploaded_by  UUID        REFERENCES users(id) ON DELETE SET NULL,
  key_prefix   TEXT        NOT NULL,          -- e.g. campaigns/<id>/<sha256-24>  (variants: -400.webp, -800.webp, -1600.webp)
  sha256       CHAR(64)    NOT NULL,          -- hash of the normalised 1600px WebP (integrity / future on-chain commitment)
  width        INT         NOT NULL,          -- of the largest variant
  height       INT         NOT NULL,
  bytes        INT         NOT NULL,
  alt_text     TEXT        NOT NULL DEFAULT '',
  position     INT         NOT NULL DEFAULT 0,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (campaign_id, sha256)                -- the same picture can't be added twice
);
CREATE INDEX idx_campaign_images_campaign ON campaign_images(campaign_id, position);
