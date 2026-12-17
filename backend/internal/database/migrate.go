package database

import (
	"context"
	"fmt"

	"github.com/jmoiron/sqlx"
)

// migrations are idempotent statements applied on every start. MariaDB's
// IF NOT EXISTS clauses make re-running them a no-op, so an existing database
// is upgraded in place and a fresh one created from scripts/schema.sql is left
// untouched. Keep this list in sync with scripts/migrations/.
var migrations = []struct {
	name string
	sql  string
}{
	{"items.is_public", `ALTER TABLE items ADD COLUMN IF NOT EXISTS is_public BOOLEAN NOT NULL DEFAULT FALSE`},
	{"items.public_token", `ALTER TABLE items ADD COLUMN IF NOT EXISTS public_token VARCHAR(64) NULL`},
	{"items.public_at", `ALTER TABLE items ADD COLUMN IF NOT EXISTS public_at DATETIME NULL`},
	{"items.plain_size", `ALTER TABLE items ADD COLUMN IF NOT EXISTS plain_size BIGINT UNSIGNED NULL`},
	{"uq_items_public_token", `CREATE UNIQUE INDEX IF NOT EXISTS uq_items_public_token ON items (public_token)`},
	// Older rows only stored the encrypted size; every sealed block adds 28
	// bytes (nonce + tag), so the original size can be derived exactly.
	{"backfill items.plain_size", `UPDATE items
	    SET plain_size = GREATEST(CAST(size AS SIGNED) - 28 * (CASE WHEN is_chunked = 1 AND chunk_count > 0 THEN chunk_count ELSE 1 END), 0)
	  WHERE type = 'file' AND plain_size IS NULL`},
	{"chunk_uploads.idx_created", `CREATE INDEX IF NOT EXISTS idx_chunk_uploads_created ON chunk_uploads (created_at)`},
}

// Migrate applies the idempotent schema upgrades.
func Migrate(ctx context.Context, db *sqlx.DB) error {
	for _, m := range migrations {
		if _, err := db.ExecContext(ctx, m.sql); err != nil {
			return fmt.Errorf("migration %q: %w", m.name, err)
		}
	}
	return nil
}
