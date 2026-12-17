package service

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"github.com/google/uuid"

	"filebox/internal/encryption"
	"filebox/internal/entity"
	"filebox/internal/repository"
	"filebox/internal/storage"
	"filebox/internal/utils"
)

// ChunkFileMeta bundles the metadata for a chunked upload. It is stored as JSON
// in the chunk_uploads table so the finalize step can create the item row.
type ChunkFileMeta struct {
	Directory string   `json:"directory"`
	Name      string   `json:"name"`
	Ext       string   `json:"ext"`
	MIME      string   `json:"mime"`
	Password  string   `json:"password,omitempty"`
	Favorite  bool     `json:"favorite,omitempty"`
	ShareWith []string `json:"share_with,omitempty"`
	TotalSize int64    `json:"total_size"`
}

// ChunkUploadService manages chunked upload sessions: create, receive chunks,
// and assemble them into a final file.
type ChunkUploadService struct {
	chunkRepo    *repository.ChunkUploadRepository
	itemRepo     *repository.ItemRepository
	userRepo     *repository.UserRepository
	storage      *storage.LocalStorage
	enc          *encryption.Service
	items        *ItemService
	maxChunkSize int64
}

// NewChunkUploadService creates a ChunkUploadService. maxChunkSize caps the
// chunk size a client may request (0 = no cap).
func NewChunkUploadService(chunkRepo *repository.ChunkUploadRepository, itemRepo *repository.ItemRepository, userRepo *repository.UserRepository, st *storage.LocalStorage, enc *encryption.Service, items *ItemService, maxChunkSize int64) *ChunkUploadService {
	return &ChunkUploadService{
		chunkRepo:    chunkRepo,
		itemRepo:     itemRepo,
		userRepo:     userRepo,
		storage:      st,
		enc:          enc,
		items:        items,
		maxChunkSize: maxChunkSize,
	}
}

// expectedChunkLen returns the plaintext length chunk index must have.
func expectedChunkLen(index, totalChunks int, chunkSize, totalSize int64) int64 {
	if index < totalChunks-1 {
		return chunkSize
	}
	return totalSize - chunkSize*int64(totalChunks-1)
}

// Init creates a new chunked upload session and returns its ID.
func (s *ChunkUploadService) Init(ctx context.Context, userID uint64, chunkSize, totalChunks int, totalSize int64, meta ChunkFileMeta) (string, error) {
	if chunkSize <= 0 {
		return "", NewUserError("chunk size must be positive")
	}
	if s.maxChunkSize > 0 && int64(chunkSize) > s.maxChunkSize {
		return "", NewUserError(fmt.Sprintf("chunk size may not exceed %d bytes", s.maxChunkSize))
	}
	if totalSize <= 0 {
		return "", NewUserError("total size must be positive")
	}
	wantChunks := (totalSize + int64(chunkSize) - 1) / int64(chunkSize)
	if int64(totalChunks) != wantChunks {
		return "", NewUserError(fmt.Sprintf("total chunks must be %d for this file size", wantChunks))
	}

	name := meta.Name
	if name == "" {
		name = "file" + meta.Ext
	}
	fullName, ext, err := splitFileName(name)
	if err != nil {
		return "", err
	}
	meta.Name = fullName
	meta.Ext = ext
	meta.TotalSize = totalSize
	if err := ValidateFilePassword(meta.Password, fullName); err != nil {
		return "", err
	}

	if _, err := resolveFolderForService(ctx, s.itemRepo, userID, meta.Directory); err != nil {
		return "", err
	}
	if err := checkQuota(ctx, s.userRepo, userID, encryptedSize(totalSize, totalChunks)); err != nil {
		return "", err
	}

	metaJSON, err := json.Marshal(meta)
	if err != nil {
		return "", fmt.Errorf("marshal chunk metadata: %w", err)
	}

	uploadID := uuid.NewString()
	cu := &entity.ChunkUpload{
		ID:          uploadID,
		UserID:      userID,
		TotalChunks: totalChunks,
		ChunkSize:   chunkSize,
		Metadata:    string(metaJSON),
	}
	if err := s.chunkRepo.Create(ctx, cu); err != nil {
		return "", err
	}
	return uploadID, nil
}

// encryptedSize is the on-disk size of a file sealed in n blocks.
func encryptedSize(plain int64, blocks int) uint64 {
	return uint64(plain) + uint64(blocks)*entity.EncryptionOverhead
}

// UploadChunk receives one plaintext chunk for a session, checks its length,
// encrypts it, and stores the ciphertext on disk. Re-sending a chunk replaces
// it, so clients can safely retry.
func (s *ChunkUploadService) UploadChunk(ctx context.Context, userID uint64, uploadID string, index int, content io.Reader) error {
	if index < 0 {
		return NewUserError("chunk index must be non-negative")
	}

	cu, err := s.chunkRepo.GetByIDAndUser(ctx, uploadID, userID)
	if err != nil {
		if errors.Is(err, repository.ErrNotFound) {
			return NewUserError("upload session not found")
		}
		return err
	}
	if cu.CompletedAt != nil {
		return NewUserError("upload session already completed")
	}
	if index >= cu.TotalChunks {
		return NewUserError("chunk index out of range")
	}
	meta, err := decodeChunkMeta(cu)
	if err != nil {
		return err
	}

	want := expectedChunkLen(index, cu.TotalChunks, int64(cu.ChunkSize), meta.TotalSize)
	plain, err := io.ReadAll(io.LimitReader(content, want+1))
	if err != nil {
		return fmt.Errorf("read chunk: %w", err)
	}
	if int64(len(plain)) != want {
		return NewUserError(fmt.Sprintf("chunk %d must be %d bytes, got %d", index, want, len(plain)))
	}

	cipher, err := s.enc.EncryptChunk(plain)
	if err != nil {
		return fmt.Errorf("encrypt chunk: %w", err)
	}

	if _, err := s.storage.SaveChunk(uploadID, index, bytes.NewReader(cipher)); err != nil {
		return err
	}
	return nil
}

// Status returns the list of chunk indexes that have been received.
func (s *ChunkUploadService) Status(ctx context.Context, userID uint64, uploadID string) (int, []int, error) {
	cu, err := s.chunkRepo.GetByIDAndUser(ctx, uploadID, userID)
	if err != nil {
		if errors.Is(err, repository.ErrNotFound) {
			return 0, nil, NewUserError("upload session not found")
		}
		return 0, nil, err
	}

	sizes, err := s.storage.ListChunkSizes(uploadID)
	if err != nil {
		return 0, nil, err
	}

	received := make([]int, 0, len(sizes))
	for i, size := range sizes {
		if size > 0 && i < cu.TotalChunks {
			received = append(received, i)
		}
	}
	return cu.TotalChunks, received, nil
}

func decodeChunkMeta(cu *entity.ChunkUpload) (ChunkFileMeta, error) {
	var meta ChunkFileMeta
	if err := json.Unmarshal([]byte(cu.Metadata), &meta); err != nil {
		return meta, fmt.Errorf("decode chunk metadata: %w", err)
	}
	if meta.TotalSize <= 0 {
		// Sessions created by an older server did not record the total size.
		meta.TotalSize = int64(cu.TotalChunks) * int64(cu.ChunkSize)
	}
	return meta, nil
}

// Complete verifies all chunks are present, assembles them into the final file,
// creates the item row, and cleans up the temporary chunk directory.
func (s *ChunkUploadService) Complete(ctx context.Context, userID uint64, uploadID string) (*entity.Item, error) {
	cu, err := s.chunkRepo.GetByIDAndUser(ctx, uploadID, userID)
	if err != nil {
		if errors.Is(err, repository.ErrNotFound) {
			return nil, NewUserError("upload session not found")
		}
		return nil, err
	}
	// Claim the session so two concurrent "complete" calls cannot both
	// assemble it and create duplicate files.
	claimed, err := s.chunkRepo.Claim(ctx, uploadID, userID)
	if err != nil {
		return nil, err
	}
	if !claimed {
		return nil, NewUserError("upload session already completed")
	}
	item, err := s.assemble(ctx, userID, cu)
	if err != nil {
		_ = s.chunkRepo.Release(context.Background(), uploadID)
		return nil, err
	}
	_ = s.storage.DeleteChunkDir(uploadID)
	return item, nil
}

func (s *ChunkUploadService) assemble(ctx context.Context, userID uint64, cu *entity.ChunkUpload) (*entity.Item, error) {
	meta, err := decodeChunkMeta(cu)
	if err != nil {
		return nil, err
	}

	parent, err := resolveFolderForService(ctx, s.itemRepo, userID, meta.Directory)
	if err != nil {
		return nil, err
	}
	var parentID *uint64
	var parentPath string
	if parent != nil {
		parentID = &parent.ID
		parentPath = parent.Path
	}

	sizes, err := s.storage.ListChunkSizes(cu.ID)
	if err != nil {
		return nil, err
	}
	if len(sizes) < cu.TotalChunks {
		return nil, NewUserError(fmt.Sprintf("missing chunks: expected %d, got %d", cu.TotalChunks, countPresent(sizes)))
	}
	for i := 0; i < cu.TotalChunks; i++ {
		want := expectedChunkLen(i, cu.TotalChunks, int64(cu.ChunkSize), meta.TotalSize) + entity.EncryptionOverhead
		if sizes[i] == 0 {
			return nil, NewUserError(fmt.Sprintf("chunk %d is missing", i))
		}
		if sizes[i] != want {
			return nil, NewUserError(fmt.Sprintf("chunk %d has the wrong size; upload it again", i))
		}
	}

	fullName, ext, err := splitFileName(meta.Name)
	if err != nil {
		return nil, err
	}
	uniqueName, err := uniqueItemName(ctx, s.itemRepo, userID, parentPath, fullName, true, 0)
	if err != nil {
		return nil, err
	}
	if err := ValidateFilePassword(meta.Password, uniqueName); err != nil {
		return nil, err
	}
	if err := checkQuota(ctx, s.userRepo, userID, encryptedSize(meta.TotalSize, cu.TotalChunks)); err != nil {
		return nil, err
	}

	var passwordHash *string
	if meta.Password != "" {
		h := utils.HashFilePassword(meta.Password)
		passwordHash = &h
	}

	relPath := filepath.Join(storage.DirUsers, strconv.FormatUint(userID, 10), uuid.NewString()+".item")
	finalPath := s.storage.FullPath(relPath)

	assembledSize, err := s.storage.AssembleChunks(cu.ID, cu.TotalChunks, finalPath)
	if err != nil {
		_ = s.storage.Delete(relPath)
		return nil, err
	}

	chunkCount := cu.TotalChunks
	chunkSize := cu.ChunkSize
	plainSize := uint64(meta.TotalSize)

	item := &entity.Item{
		UserID:       userID,
		ParentID:     parentID,
		Type:         entity.ItemTypeFile,
		Name:         uniqueName,
		Ext:          &ext,
		Path:         itemPath(parentPath, uniqueName),
		MIME:         resolveMIME(meta.MIME, ext),
		Size:         uint64(assembledSize),
		PlainSize:    &plainSize,
		StoragePath:  relPath,
		IsChunked:    true,
		ChunkCount:   &chunkCount,
		ChunkSize:    &chunkSize,
		IsFavorite:   meta.Favorite,
		PasswordHash: passwordHash,
	}

	created, err := s.itemRepo.Create(ctx, item)
	if err != nil {
		_ = s.storage.Delete(relPath)
		return nil, err
	}
	_ = s.userRepo.AddStorageUsed(ctx, userID, uint64(assembledSize), false)

	if s.items != nil {
		for _, email := range meta.ShareWith {
			email = strings.TrimSpace(strings.ToLower(email))
			if email == "" {
				continue
			}
			if _, err := s.items.shareByEmail(ctx, userID, created.ID, email); err != nil {
				utils.Log.Warn().Err(err).Uint64("item_id", created.ID).Msg("failed to auto-share chunked upload")
			}
		}
	}

	utils.Log.Info().Uint64("user_id", userID).Uint64("item_id", created.ID).Int64("size", meta.TotalSize).Int("chunks", cu.TotalChunks).Msg("chunked file uploaded")
	return created, nil
}

func countPresent(sizes []int64) int {
	n := 0
	for _, size := range sizes {
		if size > 0 {
			n++
		}
	}
	return n
}

// CleanupStale removes upload sessions (and their chunk folders) older than
// maxAge. Finished sessions are kept for the same window so a client polling
// the status after completion still gets an answer.
func (s *ChunkUploadService) CleanupStale(ctx context.Context, maxAge time.Duration) (int, error) {
	ids, err := s.chunkRepo.ListStaleIDs(ctx, time.Now().Add(-maxAge))
	if err != nil {
		return 0, err
	}
	for _, id := range ids {
		_ = s.storage.DeleteChunkDir(id)
		if err := s.chunkRepo.Delete(ctx, id); err != nil {
			return 0, err
		}
	}
	return len(ids), nil
}

// resolveFolderForService is a helper to resolve a directory path to a folder item.
func resolveFolderForService(ctx context.Context, repo *repository.ItemRepository, userID uint64, directory string) (*entity.Item, error) {
	directory = normalizePath(directory)
	if directory == "" {
		return nil, nil
	}
	item, err := repo.GetByPath(ctx, userID, directory)
	if err != nil {
		if errors.Is(err, repository.ErrNotFound) {
			return nil, NewUserError("folder not found")
		}
		return nil, err
	}
	if item.Type != entity.ItemTypeFolder {
		return nil, NewUserError("path is not a folder")
	}
	return item, nil
}
