package owtracker

import (
	"image"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// Every recorded progress screen has the button; a menu and gameplay do not.
func TestContinueButtonUp(t *testing.T) {
	files, _ := filepath.Glob("testdata/rank/*.jpg")
	for _, f := range files {
		name := filepath.Base(f)
		fh, err := os.Open(f)
		if err != nil {
			t.Fatal(err)
		}
		img, err := decodeImage(fh)
		fh.Close()
		if err != nil {
			t.Fatal(err)
		}
		got := continueButtonUp(img)
		t.Logf("%s: %v", name, got)
		if want := !strings.HasPrefix(name, "none_"); got != want {
			t.Errorf("%s: button %v, want %v", name, got, want)
		}
	}
}

// A failed OBS frame during the watch is tried again within about a second.
func TestRankOBSRetry(t *testing.T) {
	ft := newRankFlowTracker(t, true, em2)
	src := ft.getFrameSource()
	fail := true
	ft.SetFrameSource(func(w int) (image.Image, error) {
		if fail {
			return nil, ErrGameNotVisible
		}
		return src(w)
	})
	ft.countMatch()
	ft.autoTick(false)
	fail = false
	if wait := time.Until(ft.obsRetryAt); wait <= 0 || wait > rankOBSRetry {
		t.Fatalf("next OBS try in %s, want up to %s", wait, rankOBSRetry)
	}
	ft.obsRetryAt = time.Time{}
	ft.autoTick(false)
	if ft.calls != 1 {
		t.Fatalf("reader calls = %d, want 1", ft.calls)
	}
}
