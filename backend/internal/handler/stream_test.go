package handler

import (
	"bytes"
	"crypto/rand"
	"io"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"

	"github.com/gofiber/fiber/v2"

	"filebox/internal/encryption"
	"filebox/internal/entity"
	"filebox/internal/service"
	"filebox/internal/storage"
)

func TestParseRange(t *testing.T) {
	cases := []struct {
		h    string
		s, e int64
		ok   bool
	}{
		{"bytes=0-99", 0, 99, true},
		{"bytes=100-", 100, 999, true},
		{"bytes=-100", 900, 999, true},
		{"bytes=-5000", 0, 999, true},
		{"bytes=990-5000", 990, 999, true},
		{"bytes=0-0,5-9", 0, 0, true},
		{"bytes=1000-", 0, 0, false},
		{"bytes=5-2", 0, 0, false},
		{"items=0-1", 0, 0, false},
		{"bytes=-", 0, 0, false},
	}
	for _, c := range cases {
		s, e, ok := parseRange(c.h, 1000)
		if ok != c.ok || (ok && (s != c.s || e != c.e)) {
			t.Errorf("%q => %d-%d %v", c.h, s, e, ok)
		}
	}
}

func TestContentDispositionEscapes(t *testing.T) {
	if got := contentDisposition("attachment", `my "file".txt`); got != `attachment; filename="my \"file\".txt"` {
		t.Errorf("quotes: %s", got)
	}
	if got := contentDisposition("inline", "foto-ñ.jpg"); got != "inline; filename*=utf-8''foto-%C3%B1.jpg" {
		t.Errorf("utf8: %s", got)
	}
}

func TestServeItemRanges(t *testing.T) {
	key := make([]byte, 32)
	_, _ = rand.Read(key)
	enc, _ := encryption.NewService(key)
	st, err := storage.NewLocalStorage(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	data := make([]byte, 300)
	_, _ = rand.Read(data)
	var blob bytes.Buffer
	for off := 0; off < len(data); off += 128 {
		end := off + 128
		if end > len(data) {
			end = len(data)
		}
		c, _ := enc.EncryptChunk(data[off:end])
		blob.Write(c)
	}
	rel := filepath.Join("users", "1", "v.item")
	_ = os.MkdirAll(filepath.Dir(st.FullPath(rel)), 0o755)
	_ = os.WriteFile(st.FullPath(rel), blob.Bytes(), 0o600)
	cs, cc := 128, 3
	mt := "video/mp4"
	item := &entity.Item{Type: entity.ItemTypeFile, Name: "clip.mp4", StoragePath: rel, IsChunked: true, ChunkSize: &cs, ChunkCount: &cc, MIME: &mt}
	svc := service.NewItemService(nil, nil, st, enc, 10<<20)

	app := fiber.New()
	app.Get("/f", func(c *fiber.Ctx) error { return serveItem(c, svc, item, "inline") })

	do := func(rangeHeader string) (*httptestResp, error) {
		req := httptest.NewRequest("GET", "/f", nil)
		if rangeHeader != "" {
			req.Header.Set("Range", rangeHeader)
		}
		res, err := app.Test(req, -1)
		if err != nil {
			return nil, err
		}
		body, _ := io.ReadAll(res.Body)
		return &httptestResp{res.StatusCode, res.Header.Get("Content-Range"), res.Header.Get("Content-Type"), body}, nil
	}

	full, err := do("")
	if err != nil || full.code != 200 || !bytes.Equal(full.body, data) || full.ctype != "video/mp4" {
		t.Fatalf("full: %v %d %q", err, full.code, full.ctype)
	}
	part, _ := do("bytes=120-260")
	if part.code != 206 || part.crange != "bytes 120-260/300" || !bytes.Equal(part.body, data[120:261]) {
		t.Fatalf("partial: %d %q len=%d", part.code, part.crange, len(part.body))
	}
	tail, _ := do("bytes=-10")
	if tail.code != 206 || !bytes.Equal(tail.body, data[290:]) {
		t.Fatalf("suffix: %d", tail.code)
	}
	bad, _ := do("bytes=999-")
	if bad.code != 416 || bad.crange != "bytes */300" {
		t.Fatalf("unsatisfiable: %d %q", bad.code, bad.crange)
	}
}

type httptestResp struct {
	code   int
	crange string
	ctype  string
	body   []byte
}
