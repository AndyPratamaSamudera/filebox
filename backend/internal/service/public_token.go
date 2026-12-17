package service

import (
	"crypto/rand"
	"encoding/base64"
	"fmt"
	"regexp"
)

// publicTokenRe matches the URL-safe tokens produced by newPublicToken.
var publicTokenRe = regexp.MustCompile(`^[A-Za-z0-9_-]{16,64}$`)

// newPublicToken returns 24 random bytes as a 32-character URL-safe string.
// The link reveals nothing about the owner or the file path.
func newPublicToken() (string, error) {
	b := make([]byte, 24)
	if _, err := rand.Read(b); err != nil {
		return "", fmt.Errorf("generate public token: %w", err)
	}
	return base64.RawURLEncoding.EncodeToString(b), nil
}
