package service

import (
	"bytes"
	"errors"
	"fmt"
	"io"
	"os"

	"filebox/internal/encryption"
	"filebox/internal/entity"
)

// maxWholeFileDecrypt caps how large a single-block (non-chunked) file may be
// when it is decrypted in memory. Direct uploads are limited to
// UPLOAD_MAX_DIRECT (10 MB by default), so this only guards against corrupt rows.
const maxWholeFileDecrypt = 512 << 20

// PlainReader gives random access to the decrypted bytes of a stored file.
// Chunked files are decrypted one chunk at a time, so seeking inside a large
// video only decrypts the chunk that is actually read.
type PlainReader struct {
	file      *os.File
	enc       *encryption.Service
	size      int64
	chunkSize int64
	chunks    int
	pos       int64

	curIndex int
	cur      []byte

	whole *bytes.Reader // set for single-block files
}

// Size returns the plaintext length.
func (r *PlainReader) Size() int64 { return r.size }

// Read implements io.Reader.
func (r *PlainReader) Read(p []byte) (int, error) {
	if r.whole != nil {
		return r.whole.Read(p)
	}
	if r.pos >= r.size {
		return 0, io.EOF
	}
	idx := int(r.pos / r.chunkSize)
	if err := r.load(idx); err != nil {
		return 0, err
	}
	off := r.pos - int64(idx)*r.chunkSize
	n := copy(p, r.cur[off:])
	r.pos += int64(n)
	return n, nil
}

// load decrypts chunk idx into the cache.
func (r *PlainReader) load(idx int) error {
	if r.cur != nil && r.curIndex == idx {
		return nil
	}
	plainLen := r.chunkSize
	if idx == r.chunks-1 {
		plainLen = r.size - int64(idx)*r.chunkSize
	}
	buf := make([]byte, plainLen+entity.EncryptionOverhead)
	offset := int64(idx) * (r.chunkSize + entity.EncryptionOverhead)
	if n, err := r.file.ReadAt(buf, offset); n != len(buf) {
		if err == nil {
			err = io.ErrUnexpectedEOF
		}
		return fmt.Errorf("read chunk %d: %w", idx, err)
	}
	plain, err := r.enc.DecryptChunk(buf)
	if err != nil {
		return fmt.Errorf("decrypt chunk %d: %w", idx, err)
	}
	if int64(len(plain)) != plainLen {
		return fmt.Errorf("chunk %d has unexpected length", idx)
	}
	r.cur, r.curIndex = plain, idx
	return nil
}

// Seek implements io.Seeker.
func (r *PlainReader) Seek(offset int64, whence int) (int64, error) {
	if r.whole != nil {
		return r.whole.Seek(offset, whence)
	}
	var next int64
	switch whence {
	case io.SeekStart:
		next = offset
	case io.SeekCurrent:
		next = r.pos + offset
	case io.SeekEnd:
		next = r.size + offset
	default:
		return 0, errors.New("invalid whence")
	}
	if next < 0 {
		return 0, errors.New("negative position")
	}
	r.pos = next
	return next, nil
}

// Close releases the underlying file.
func (r *PlainReader) Close() error {
	if r.file != nil {
		return r.file.Close()
	}
	return nil
}

// ReadAll returns the whole plaintext (for small files such as text documents).
func (r *PlainReader) ReadAll(limit int64) ([]byte, error) {
	if r.size > limit {
		return nil, NewUserError("file is too large to open here")
	}
	if _, err := r.Seek(0, io.SeekStart); err != nil {
		return nil, err
	}
	return io.ReadAll(r)
}

// newPlainReader opens an encrypted blob for random-access reading.
func newPlainReader(path string, enc *encryption.Service, item *entity.Item) (*PlainReader, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, fmt.Errorf("open encrypted file: %w", err)
	}
	info, err := f.Stat()
	if err != nil {
		_ = f.Close()
		return nil, err
	}

	if item.IsChunked && item.ChunkSize != nil && *item.ChunkSize > 0 && item.ChunkCount != nil && *item.ChunkCount > 0 {
		chunks := *item.ChunkCount
		chunkSize := int64(*item.ChunkSize)
		plain := info.Size() - int64(chunks)*entity.EncryptionOverhead
		maxPlain := int64(chunks) * chunkSize
		if plain <= 0 || plain > maxPlain || plain <= maxPlain-chunkSize {
			_ = f.Close()
			return nil, errors.New("stored file does not match its chunk layout")
		}
		return &PlainReader{file: f, enc: enc, size: plain, chunkSize: chunkSize, chunks: chunks, curIndex: -1}, nil
	}

	if info.Size() > maxWholeFileDecrypt {
		_ = f.Close()
		return nil, errors.New("file too large to decrypt in one piece")
	}
	cipher, err := io.ReadAll(f)
	_ = f.Close()
	if err != nil {
		return nil, fmt.Errorf("read encrypted file: %w", err)
	}
	plain, err := enc.DecryptBytes(cipher)
	if err != nil {
		return nil, fmt.Errorf("decrypt file: %w", err)
	}
	return &PlainReader{enc: enc, size: int64(len(plain)), whole: bytes.NewReader(plain)}, nil
}

// OpenPlain opens a file's decrypted content for streaming.
func (s *ItemService) OpenPlain(item *entity.Item) (*PlainReader, error) {
	if item.Type != entity.ItemTypeFile || item.StoragePath == "" {
		return nil, NewUserError("only files can be opened")
	}
	return newPlainReader(s.storage.FullPath(item.StoragePath), s.enc, item)
}
