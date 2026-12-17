package service

import (
	"errors"
	"testing"
)

func TestPickUniqueNameSkipsTakenNames(t *testing.T) {
	taken := map[string]bool{"photo.jpg": true, "photo_1.jpg": true}
	calls := 0
	got, err := pickUniqueName("photo", ".jpg", func(c string) (bool, error) {
		calls++
		return taken[c], nil
	})
	if err != nil || got != "photo_2.jpg" {
		t.Fatalf("got %q, %v; want photo_2.jpg", got, err)
	}
	if calls != 3 {
		t.Fatalf("expected 3 lookups, got %d", calls)
	}
}

func TestPickUniqueNameFolders(t *testing.T) {
	got, _ := pickUniqueName("Projects", "", func(c string) (bool, error) { return c == "Projects", nil })
	if got != "Projects_1" {
		t.Fatalf("got %q", got)
	}
}

func TestPickUniqueNameIsBounded(t *testing.T) {
	_, err := pickUniqueName("a", ".txt", func(string) (bool, error) { return true, nil })
	if err == nil || !IsUserError(err) {
		t.Fatalf("expected a user error when every name is taken, got %v", err)
	}
}

func TestPickUniqueNamePropagatesErrors(t *testing.T) {
	boom := errors.New("db down")
	if _, err := pickUniqueName("a", ".txt", func(string) (bool, error) { return false, boom }); !errors.Is(err, boom) {
		t.Fatalf("expected db error, got %v", err)
	}
}

func TestSplitFileName(t *testing.T) {
	cases := []struct {
		in, full, ext string
		ok            bool
	}{
		{"Holiday.JPG", "Holiday.jpg", ".jpg", true},
		{"  report v2.pdf ", "report v2.pdf", ".pdf", true},
		{"C:\\Users\\me\\notes.txt", "notes.txt", ".txt", true},
		{"../../etc/passwd.txt", "passwd.txt", ".txt", true},
		{"backup.tar.gz", "backup.tar.gz", ".gz", true},
		{"README", "", "", false},
		{"bad<name>.txt", "", "", false},
		{"", "", "", false},
	}
	for _, c := range cases {
		full, ext, err := splitFileName(c.in)
		if (err == nil) != c.ok || full != c.full || ext != c.ext {
			t.Errorf("splitFileName(%q) = %q, %q, %v", c.in, full, ext, err)
		}
	}
}

func TestResolveMIME(t *testing.T) {
	if got := resolveMIME("", ".mp4"); got == nil || *got != "video/mp4" {
		t.Fatalf("mp4 guess: %v", got)
	}
	if got := resolveMIME("application/octet-stream", ".png"); got == nil || *got != "image/png" {
		t.Fatalf("png guess: %v", got)
	}
	if got := resolveMIME("audio/mpeg; charset=binary", ".bin"); got == nil || *got != "audio/mpeg" {
		t.Fatalf("declared type should win: %v", got)
	}
	if got := resolveMIME("", ".unknownext"); got != nil {
		t.Fatalf("expected nil, got %v", *got)
	}
}

func TestExpectedChunkLen(t *testing.T) {
	// 25 bytes in chunks of 10 -> 10, 10, 5
	for i, want := range []int64{10, 10, 5} {
		if got := expectedChunkLen(i, 3, 10, 25); got != want {
			t.Errorf("chunk %d: got %d want %d", i, got, want)
		}
	}
	if got := expectedChunkLen(1, 2, 10, 20); got != 10 {
		t.Errorf("exact multiple: got %d", got)
	}
}

func TestPublicTokens(t *testing.T) {
	seen := map[string]bool{}
	for i := 0; i < 100; i++ {
		tok, err := newPublicToken()
		if err != nil || !publicTokenRe.MatchString(tok) || seen[tok] {
			t.Fatalf("bad token %q %v", tok, err)
		}
		seen[tok] = true
	}
	if publicTokenRe.MatchString("../../etc") || publicTokenRe.MatchString("short") {
		t.Fatal("token pattern too loose")
	}
}
