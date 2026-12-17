package handler

import (
	"fmt"
	"io"
	"mime"
	"path/filepath"
	"strconv"
	"strings"

	"github.com/gofiber/fiber/v2"

	"filebox/internal/entity"
	"filebox/internal/service"
	"filebox/internal/utils"
)

// parseRange parses a single "bytes=start-end" range against a body of the
// given size. Multi-range requests are answered with the first range, which is
// what browsers' media players expect.
func parseRange(header string, size int64) (start, end int64, ok bool) {
	header = strings.TrimSpace(header)
	if !strings.HasPrefix(header, "bytes=") || size <= 0 {
		return 0, 0, false
	}
	spec := strings.TrimSpace(strings.SplitN(strings.TrimPrefix(header, "bytes="), ",", 2)[0])
	dash := strings.IndexByte(spec, '-')
	if dash < 0 {
		return 0, 0, false
	}
	first, last := strings.TrimSpace(spec[:dash]), strings.TrimSpace(spec[dash+1:])
	switch {
	case first == "" && last == "":
		return 0, 0, false
	case first == "": // suffix range: last N bytes
		n, err := strconv.ParseInt(last, 10, 64)
		if err != nil || n <= 0 {
			return 0, 0, false
		}
		if n > size {
			n = size
		}
		return size - n, size - 1, true
	default:
		s, err := strconv.ParseInt(first, 10, 64)
		if err != nil || s < 0 || s >= size {
			return 0, 0, false
		}
		e := size - 1
		if last != "" {
			v, err := strconv.ParseInt(last, 10, 64)
			if err != nil || v < s {
				return 0, 0, false
			}
			if v < e {
				e = v
			}
		}
		return s, e, true
	}
}

// contentDisposition builds a header value that survives quotes and
// non-ASCII characters in file names.
func contentDisposition(kind, name string) string {
	if v := mime.FormatMediaType(kind, map[string]string{"filename": name}); v != "" {
		return v
	}
	return kind
}

// activeTypes can run script when opened directly in the browser; they are
// sandboxed so an uploaded page cannot act as the signed-in user.
var activeTypes = map[string]bool{
	"text/html": true, "application/xhtml+xml": true, "image/svg+xml": true,
	"text/xml": true, "application/xml": true, "text/javascript": true, "application/javascript": true,
}

// contentTypeFor picks the response type for a stored file.
func contentTypeFor(item *entity.Item) string {
	ct := ""
	if item.MIME != nil {
		ct = strings.TrimSpace(*item.MIME)
	}
	if ct == "" || ct == "application/octet-stream" {
		ct = mime.TypeByExtension(strings.ToLower(filepath.Ext(item.FullName())))
	}
	if ct == "" {
		ct = "application/octet-stream"
	}
	return ct
}

// readCloser lets fasthttp close the file once the body has been streamed.
type readCloser struct {
	io.Reader
	closer io.Closer
}

func (r *readCloser) Close() error { return r.closer.Close() }

// serveItem streams a file's decrypted bytes with HTTP Range support so videos
// can seek and downloads can resume. disposition is "inline" or "attachment".
func serveItem(c *fiber.Ctx, svc *service.ItemService, item *entity.Item, disposition string) error {
	r, err := svc.OpenPlain(item)
	if err != nil {
		utils.Log.Error().Err(err).Uint64("item_id", item.ID).Msg("failed to open file")
		return respondError(c, err)
	}
	size := r.Size()
	ct := contentTypeFor(item)
	base := strings.SplitN(ct, ";", 2)[0]

	c.Set(fiber.HeaderContentType, ct)
	c.Set(fiber.HeaderContentDisposition, contentDisposition(disposition, item.Name))
	c.Set(fiber.HeaderAcceptRanges, "bytes")
	c.Set("X-Content-Type-Options", "nosniff")
	c.Set(fiber.HeaderCacheControl, "private, no-store")
	if disposition == "inline" && activeTypes[strings.ToLower(base)] {
		c.Set("Content-Security-Policy", "sandbox")
	}

	start, end, status := int64(0), size-1, fiber.StatusOK
	if rh := c.Get(fiber.HeaderRange); rh != "" && size > 0 {
		s, e, ok := parseRange(rh, size)
		if !ok {
			_ = r.Close()
			c.Set(fiber.HeaderContentRange, fmt.Sprintf("bytes */%d", size))
			return c.SendStatus(fiber.StatusRequestedRangeNotSatisfiable)
		}
		start, end, status = s, e, fiber.StatusPartialContent
		c.Set(fiber.HeaderContentRange, fmt.Sprintf("bytes %d-%d/%d", start, end, size))
	}
	length := end - start + 1
	if size == 0 {
		length = 0
	}
	c.Status(status)
	if c.Method() == fiber.MethodHead || length == 0 {
		_ = r.Close()
		c.Set(fiber.HeaderContentLength, strconv.FormatInt(length, 10))
		return nil
	}
	if _, err := r.Seek(start, io.SeekStart); err != nil {
		_ = r.Close()
		return respondError(c, err)
	}
	return c.SendStream(&readCloser{Reader: io.LimitReader(r, length), closer: r}, int(length))
}
