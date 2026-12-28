package owtracker

import (
	"image"
	"image/draw"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// testdata/banners_quick: the middle of real 480 px stream frames (strip at 152,86).
func quickFrame(t *testing.T, path string) image.Image {
	t.Helper()
	strip := loadSample(t, path)
	frame := image.NewRGBA(image.Rect(0, 0, 480, 270))
	draw.Draw(frame, strip.Bounds().Add(image.Pt(152, 86)), strip, strip.Bounds().Min, draw.Src)
	return frame
}

// Quick Play shows the word lower than Competitive. win*/loss* must count once,
// from the Quick Play place; everything else shown there (round ends, hero-select
// and map-vote ribbons, menus) must not count at all.
func TestQuickPlayBanner(t *testing.T) {
	files, _ := filepath.Glob("testdata/banners_quick/*.png")
	if len(files) < 6 {
		t.Fatalf("only %d samples", len(files))
	}
	for _, f := range files {
		name := filepath.Base(f)
		s, err := NewCNNScanner("")
		if err != nil {
			t.Fatal(err)
		}
		frame := quickFrame(t, f)
		t0 := time.Date(2026, 12, 28, 12, 0, 0, 0, time.UTC)
		var got []Outcome
		for i := 0; i < 16; i++ {
			r, o, ok := s.Frame(frame, t0.Add(time.Duration(i)*250*time.Millisecond))
			if ok {
				got = append(got, o)
				if !r.Quick {
					t.Errorf("%s: not marked as the Quick Play place", name)
				}
			}
		}
		var want Outcome
		switch {
		case strings.HasPrefix(name, "win"):
			want = OutcomeWin
		case strings.HasPrefix(name, "loss"):
			want = OutcomeLoss
		}
		if want == "" && len(got) != 0 {
			t.Errorf("%s: counted %v, want nothing", name, got)
		}
		if want != "" && (len(got) != 1 || got[0] != want) {
			t.Errorf("%s: counted %v, want one %s", name, got, want)
		}
	}
}

// Competitive wins the tie: while the score place shows a word, the Quick Play
// place is not listened to.
func TestScorePlaceGoesFirst(t *testing.T) {
	var v bannerVotes
	t0 := time.Date(2026, 12, 28, 12, 0, 0, 0, time.UTC)
	for i := 0; i < 8; i++ {
		r := v.add(t0.Add(time.Duration(i)*250*time.Millisecond), 0.99, 0, 0, 0.99)
		if r.Quick || r.Outcome == OutcomeLoss {
			t.Fatalf("frame %d: %+v", i, r)
		}
	}
}

// The screen capture takes one rectangle and cuts it up; that must give exactly
// the zones cut out of a full frame (the OBS path), at any window size.
func TestBannerStackMatchesFullFrame(t *testing.T) {
	for _, sz := range [][2]int{{1920, 1080}, {2560, 1440}, {3840, 2160}, {3440, 1440}, {1680, 1050}, {1280, 720}, {1366, 768}} {
		full := image.NewRGBA(image.Rect(0, 0, sz[0], sz[1]))
		want := cropBanners(full, defaultZone)
		r, rows := bannerStack(100, 50, sz[0], sz[1], defaultZone)
		if !r.In(full.Bounds().Add(image.Pt(100, 50))) {
			t.Fatalf("%v: capture %v leaves the window", sz, r)
		}
		shot := full.SubImage(r.Sub(image.Pt(100, 50)))
		if got := cropRows(shot, rows.score, rows.h).Bounds(); got != want.score.Bounds() {
			t.Errorf("%v score: %v, want %v", sz, got, want.score.Bounds())
		}
		for i := range rows.quick {
			if got := cropRows(shot, rows.quick[i], rows.h).Bounds(); got != want.quick[i].Bounds() {
				t.Errorf("%v quick %d: %v, want %v", sz, i, got, want.quick[i].Bounds())
			}
		}
	}
}
