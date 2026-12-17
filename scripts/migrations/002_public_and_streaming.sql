-- FileBox 002: public download links and plaintext file sizes.
-- The server applies these statements automatically on start (see
-- backend/internal/database/migrate.go). Running this file by hand is only
-- needed if the database user lacks ALTER privileges:
--   mariadb -u root -p filebox < scripts/migrations/002_public_and_streaming.sql
-- Every statement is idempotent, so running it twice is safe.

ALTER TABLE items ADD COLUMN IF NOT EXISTS is_public    BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE items ADD COLUMN IF NOT EXISTS public_token VARCHAR(64) NULL;
ALTER TABLE items ADD COLUMN IF NOT EXISTS public_at    DATETIME NULL;
ALTER TABLE items ADD COLUMN IF NOT EXISTS plain_size   BIGINT UNSIGNED NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_items_public_token ON items (public_token);

-- Derive the original size of existing files (each sealed block adds 28 bytes).
UPDATE items
   SET plain_size = GREATEST(CAST(size AS SIGNED) - 28 * (CASE WHEN is_chunked = 1 AND chunk_count > 0 THEN chunk_count ELSE 1 END), 0)
 WHERE type = 'file' AND plain_size IS NULL;

CREATE INDEX IF NOT EXISTS idx_chunk_uploads_created ON chunk_uploads (created_at);
