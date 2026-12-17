package repository

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"time"

	"github.com/jmoiron/sqlx"

	"filebox/internal/entity"
)

// ChunkUploadRepository accesses the chunk_uploads table.
type ChunkUploadRepository struct {
	db *sqlx.DB
}

// NewChunkUploadRepository creates a ChunkUploadRepository.
func NewChunkUploadRepository(db *sqlx.DB) *ChunkUploadRepository {
	return &ChunkUploadRepository{db: db}
}

// Create inserts a new chunked upload session.
func (r *ChunkUploadRepository) Create(ctx context.Context, cu *entity.ChunkUpload) error {
	_, err := r.db.ExecContext(ctx,
		`INSERT INTO chunk_uploads (id, user_id, total_chunks, chunk_size, metadata)
		 VALUES (?, ?, ?, ?, ?)`,
		cu.ID, cu.UserID, cu.TotalChunks, cu.ChunkSize, cu.Metadata)
	if err != nil {
		return fmt.Errorf("insert chunk upload: %w", err)
	}
	return nil
}

// GetByID returns a session by ID.
func (r *ChunkUploadRepository) GetByID(ctx context.Context, id string) (*entity.ChunkUpload, error) {
	var cu entity.ChunkUpload
	err := r.db.GetContext(ctx, &cu, `SELECT * FROM chunk_uploads WHERE id = ?`, id)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	return &cu, nil
}

// GetByIDAndUser returns a session only if it belongs to the given user.
func (r *ChunkUploadRepository) GetByIDAndUser(ctx context.Context, id string, userID uint64) (*entity.ChunkUpload, error) {
	var cu entity.ChunkUpload
	err := r.db.GetContext(ctx, &cu,
		`SELECT * FROM chunk_uploads WHERE id = ? AND user_id = ?`, id, userID)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	return &cu, nil
}

// MarkCompleted sets completed_at for the session.
func (r *ChunkUploadRepository) MarkCompleted(ctx context.Context, id string) error {
	_, err := r.db.ExecContext(ctx,
		`UPDATE chunk_uploads SET completed_at = CURRENT_TIMESTAMP WHERE id = ?`, id)
	return err
}

// Claim marks an open session as completed. It returns false when another
// request already claimed it, so a session is only ever assembled once.
func (r *ChunkUploadRepository) Claim(ctx context.Context, id string, userID uint64) (bool, error) {
	res, err := r.db.ExecContext(ctx,
		`UPDATE chunk_uploads SET completed_at = CURRENT_TIMESTAMP
		  WHERE id = ? AND user_id = ? AND completed_at IS NULL`, id, userID)
	if err != nil {
		return false, err
	}
	n, err := res.RowsAffected()
	return n == 1, err
}

// Release reopens a claimed session after a failed assembly so the client can retry.
func (r *ChunkUploadRepository) Release(ctx context.Context, id string) error {
	_, err := r.db.ExecContext(ctx, `UPDATE chunk_uploads SET completed_at = NULL WHERE id = ?`, id)
	return err
}

// ListStaleIDs returns sessions created before the cutoff (finished or not).
func (r *ChunkUploadRepository) ListStaleIDs(ctx context.Context, before time.Time) ([]string, error) {
	var ids []string
	err := r.db.SelectContext(ctx, &ids, `SELECT id FROM chunk_uploads WHERE created_at < ?`, before)
	return ids, err
}

// Delete removes a session.
func (r *ChunkUploadRepository) Delete(ctx context.Context, id string) error {
	_, err := r.db.ExecContext(ctx, `DELETE FROM chunk_uploads WHERE id = ?`, id)
	return err
}
