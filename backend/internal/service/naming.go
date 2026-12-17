package service

import (
	"context"
	"errors"
	"fmt"
	"mime"
	"path/filepath"
	"strings"

	"filebox/internal/entity"
	"filebox/internal/repository"
)

// maxNameAttempts bounds the search for a free name so a broken lookup can
// never spin forever.
const maxNameAttempts = 10000

// pickUniqueName returns base+ext, or base_N+ext for the first N where taken
// reports false. Files keep their extension at the end ("photo_2.jpg");
// folders pass an empty ext ("Projects_2").
func pickUniqueName(base, ext string, taken func(candidate string) (bool, error)) (string, error) {
	for i := 0; i < maxNameAttempts; i++ {
		candidate := base + ext
		if i > 0 {
			candidate = fmt.Sprintf("%s_%d%s", base, i, ext)
		}
		used, err := taken(candidate)
		if err != nil {
			return "", err
		}
		if !used {
			return candidate, nil
		}
	}
	return "", NewUserError("could not find a free name for this item")
}

// uniqueItemName finds a name that is free under parentPath. Uniqueness is
// checked on the full item path, which is what the unique_user_path index
// enforces (case-insensitively). excludeID lets an item keep its own name when
// it is renamed to the same value.
func uniqueItemName(ctx context.Context, repo *repository.ItemRepository, userID uint64, parentPath, name string, isFile bool, excludeID uint64) (string, error) {
	base, ext := name, ""
	if isFile {
		ext = filepath.Ext(name)
		base = strings.TrimSuffix(name, ext)
	}
	return pickUniqueName(base, ext, func(candidate string) (bool, error) {
		existing, err := repo.GetByPath(ctx, userID, itemPath(parentPath, candidate))
		if errors.Is(err, repository.ErrNotFound) {
			return false, nil
		}
		if err != nil {
			return false, err
		}
		return existing.ID != excludeID, nil
	})
}

// splitFileName validates an uploaded file name and returns it trimmed, with
// its extension lower-cased.
func splitFileName(name string) (full, ext string, err error) {
	name = strings.TrimSpace(filepath.Base(strings.ReplaceAll(name, "\\", "/")))
	if name == "" || name == "." || name == "/" {
		return "", "", NewUserError("file name is required")
	}
	ext = filepath.Ext(name)
	if ext == "" || ext == "." {
		return "", "", NewUserError("only files with an extension can be uploaded")
	}
	base := strings.TrimSuffix(name, ext)
	if err := validateItemName(base); err != nil {
		return "", "", err
	}
	if err := validateItemName(strings.TrimPrefix(ext, ".")); err != nil {
		return "", "", NewUserError("invalid file extension")
	}
	ext = strings.ToLower(ext)
	return base + ext, ext, nil
}

// resolveMIME keeps a meaningful client-supplied type and otherwise guesses
// one from the extension, so previews work for every upload path.
func resolveMIME(declared, ext string) *string {
	declared = strings.TrimSpace(declared)
	if mt, _, err := mime.ParseMediaType(declared); err == nil {
		declared = mt
	} else {
		declared = ""
	}
	if declared == "" || declared == "application/octet-stream" {
		if guess := mime.TypeByExtension(ext); guess != "" {
			mt, _, _ := mime.ParseMediaType(guess)
			declared = mt
		}
	}
	if declared == "" {
		return nil
	}
	return &declared
}

// storageLimit returns a user's quota in bytes (0 = unlimited).
func storageLimit(u *entity.User) uint64 {
	if u.TotalStorage > 0 {
		return u.TotalStorage
	}
	return u.StorageQuota
}

// checkQuota rejects an upload that would push the user past their quota.
func checkQuota(ctx context.Context, users *repository.UserRepository, userID, add uint64) error {
	u, err := users.GetByID(ctx, userID)
	if err != nil {
		return err
	}
	limit := storageLimit(u)
	if limit > 0 && u.StorageUsed+add > limit {
		return NewUserError("not enough storage space for this upload")
	}
	return nil
}
