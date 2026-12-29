package owtracker

import (
	"image"
	"image/color"
	"image/draw"
	"sync/atomic"
	"testing"
	"time"
)

// buttonFrame is a black game frame, with the Continue button or without.
func buttonFrame(up bool) image.Image {
	img := image.NewRGBA(image.Rect(0, 0, rankFrameWidth, rankFrameWidth*9/16))
	draw.Draw(img, img.Bounds(), image.Black, image.Point{}, draw.Src)
	if up {
		draw.Draw(img, image.Rect(640, 630, 790, 676), image.NewUniform(color.RGBA{235, 95, 25, 255}), image.Point{}, draw.Src)
	}
	return img
}

func TestRankQueueRun(t *testing.T) {
	t0 := time.Date(2026, 12, 29, 12, 0, 0, 0, time.UTC)
	on, off := buttonFrame(true), buttonFrame(false)
	at := func(ms int) time.Time { return t0.Add(time.Duration(ms) * time.Millisecond) }
	var q rankQueue
	if _, start := q.see(at(0), off); start {
		t.Fatal("run started with no button")
	}
	run, start := q.see(at(250), on)
	if !start {
		t.Fatal("button up: no run")
	}
	if _, again := q.see(at(300), on); again {
		t.Fatal("second run started during the first")
	}
	if !q.add(run, at(400), on) || !q.add(run, at(700), off) {
		t.Fatal("run ended while the button was up or just gone")
	}
	if q.add(run, at(1000), off) {
		t.Fatal("run goes on long after the button is gone")
	}
	for i, want := range []int{400, 700, 1000} { // in order, nothing lost
		if s, ok, busy := q.next(); !ok || !busy || !s.at.Equal(at(want)) {
			t.Fatalf("shot %d: %v %v %v", i, s.at, ok, busy)
		}
	}
	if _, ok, busy := q.next(); ok || busy {
		t.Fatal("queue not empty at the end")
	}

	// The button stays up (nobody at the PC): one run of rankGrabFor, then no more
	// until the button has been gone.
	run, _ = q.see(at(2000), on)
	if q.add(run, at(2000).Add(rankGrabFor), on) {
		t.Fatal("run longer than rankGrabFor")
	}
	if _, start := q.see(at(13000), on); start {
		t.Fatal("new run for the same button")
	}
	q.see(at(13250), off)
	if _, start := q.see(at(13500), on); !start {
		t.Fatal("the button came back: want a run")
	}
	q.reset()
	if q.add(run+1, at(13600), on) {
		t.Fatal("a frame of the old run got in after reset")
	}
}

// The rank is up for 0.3 s and every read takes 0.15 s, the first ones find no
// label: a loop that reads between captures would miss it, the queue does not.
func TestRankFlashCaughtWithSlowReader(t *testing.T) {
	ft := newRankFlowTracker(t, true)
	var start atomic.Int64
	since := func() time.Duration { return time.Since(time.Unix(0, start.Load())) }
	marked := func(up bool, mark uint8) image.Image {
		img := buttonFrame(up).(*image.RGBA)
		draw.Draw(img, image.Rect(500, 125, 780, 165), image.NewUniform(color.Gray{Y: mark}), image.Point{}, draw.Src)
		return img
	}
	idle, faint, clear, gone := marked(true, 0), marked(true, 100), marked(true, 200), marked(false, 0)
	ft.SetFrameSource(func(int) (image.Image, error) {
		switch d := since(); {
		case d < 700*time.Millisecond:
			return idle, nil
		case d < 850*time.Millisecond:
			return faint, nil
		case d < 1000*time.Millisecond:
			return clear, nil
		}
		return gone, nil
	})
	ft.rankReader = func(c rankCut) (RankRead, error) {
		g, _, _, _ := c.role.At(150, 20).RGBA()
		switch g >> 8 {
		case 100:
			time.Sleep(250 * time.Millisecond)
			return roleOnly, nil
		case 200:
			return em2, nil
		}
		time.Sleep(50 * time.Millisecond)
		return RankRead{}, nil
	}
	start.Store(time.Now().UnixNano())
	ft.countMatch()
	for since() < 6*time.Second && ft.rank.active() {
		time.Sleep(ft.autoTick(false))
	}
	if len(ft.applied) != 1 || ft.applied[0] != em2 {
		t.Fatalf("applied %+v, want one %+v", ft.applied, em2)
	}
}
