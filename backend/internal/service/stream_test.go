package service

import (
	"bytes"
	"crypto/rand"
	"io"
	"os"
	"path/filepath"
	"testing"

	"filebox/internal/encryption"
	"filebox/internal/entity"
)

func testEnc(t *testing.T) *encryption.Service {
	t.Helper()
	key := make([]byte, 32)
	_, _ = rand.Read(key)
	enc, err := encryption.NewService(key)
	if err != nil {
		t.Fatal(err)
	}
	return enc
}

// writeChunked stores data the same way UploadChunk + AssembleChunks do.
func writeChunked(t *testing.T, enc *encryption.Service, data []byte, chunk int) (string, *entity.Item) {
	t.Helper()
	var blob bytes.Buffer
	count := 0
	for off := 0; off < len(data); off += chunk {
		end := off + chunk
		if end > len(data) {
			end = len(data)
		}
		c, err := enc.EncryptChunk(data[off:end])
		if err != nil {
			t.Fatal(err)
		}
		blob.Write(c)
		count++
	}
	path := filepath.Join(t.TempDir(), "x.item")
	if err := os.WriteFile(path, blob.Bytes(), 0o600); err != nil {
		t.Fatal(err)
	}
	cs := chunk
	return path, &entity.Item{Type: entity.ItemTypeFile, IsChunked: true, ChunkSize: &cs, ChunkCount: &count, Size: uint64(blob.Len())}
}

func TestPlainReaderChunkedRandomAccess(t *testing.T) {
	enc := testEnc(t)
	data := make([]byte, 1000)
	_, _ = rand.Read(data)
	path, item := writeChunked(t, enc, data, 64)
	if got := item.PlainLength(); got != 1000 {
		t.Fatalf("derived plain length %d", got)
	}
	r, err := newPlainReader(path, enc, item)
	if err != nil {
		t.Fatal(err)
	}
	defer r.Close()
	if r.Size() != 1000 {
		t.Fatalf("size %d", r.Size())
	}
	all, err := io.ReadAll(r)
	if err != nil || !bytes.Equal(all, data) {
		t.Fatalf("full read mismatch: %v", err)
	}
	for _, rg := range [][2]int64{{0, 1}, {63, 66}, {64, 128}, {500, 999}, {990, 1000}, {999, 1000}} {
		if _, err := r.Seek(rg[0], io.SeekStart); err != nil {
			t.Fatal(err)
		}
		buf, err := io.ReadAll(io.LimitReader(r, rg[1]-rg[0]))
		if err != nil || !bytes.Equal(buf, data[rg[0]:rg[1]]) {
			t.Fatalf("range %v mismatch (%v)", rg, err)
		}
	}
}

func TestPlainReaderExactMultipleOfChunk(t *testing.T) {
	enc := testEnc(t)
	data := bytes.Repeat([]byte("abcd"), 32) // 128 bytes, chunks of 64
	path, item := writeChunked(t, enc, data, 64)
	r, err := newPlainReader(path, enc, item)
	if err != nil {
		t.Fatal(err)
	}
	defer r.Close()
	got, _ := io.ReadAll(r)
	if !bytes.Equal(got, data) {
		t.Fatal("mismatch")
	}
}

func TestPlainReaderDirectFile(t *testing.T) {
	enc := testEnc(t)
	data := []byte("hello filebox")
	combined, _, _, err := enc.EncryptBytes(data)
	if err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(t.TempDir(), "d.item")
	_ = os.WriteFile(path, combined, 0o600)
	item := &entity.Item{Type: entity.ItemTypeFile, Size: uint64(len(combined))}
	if item.PlainLength() != uint64(len(data)) {
		t.Fatalf("plain length %d", item.PlainLength())
	}
	r, err := newPlainReader(path, enc, item)
	if err != nil {
		t.Fatal(err)
	}
	defer r.Close()
	_, _ = r.Seek(6, io.SeekStart)
	got, _ := io.ReadAll(r)
	if string(got) != "filebox" {
		t.Fatalf("got %q", got)
	}
}

func TestPlainReaderRejectsWrongKeyAndLayout(t *testing.T) {
	enc := testEnc(t)
	path, item := writeChunked(t, enc, bytes.Repeat([]byte{1}, 200), 64)
	r, err := newPlainReader(path, testEnc(t), item)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := io.ReadAll(r); err == nil {
		t.Fatal("expected decrypt error with the wrong key")
	}
	r.Close()
	bad := 32
	item.ChunkSize = &bad
	if _, err := newPlainReader(path, enc, item); err == nil {
		t.Fatal("expected layout error")
	}
}
