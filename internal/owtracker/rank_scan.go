package owtracker

import (
	"image"
	"path/filepath"
	"time"
)

// RankScanner runs the auto rank reader over recorded frames (cmd/owrank),
// with the same watch logic as the live widget.
type RankScanner struct {
	ocr *winOCR
	dir string
	w   rankWatch
	q   rankQueue
	run int
}

func NewRankScanner(workDir string) *RankScanner {
	return &RankScanner{ocr: newWinOCR(workDir), dir: filepath.Join(workDir, ".ocr")}
}

func (s *RankScanner) Close() { s.ocr.Close() }

// Start opens the post-match watch (call when a win/loss is counted).
func (s *RankScanner) Start(at time.Time, expect func(RankRead) bool) { s.w.start(at, expect) }

func (s *RankScanner) Active() bool { return s.w.active() }

// Read is one frame through the reader, without the watch.
func (s *RankScanner) Read(frame image.Image) (RankRead, error) {
	return ReadRankScreen(s.ocr, s.dir, frame)
}

// Frame reads one frame during the watch; ok is true once per match.
func (s *RankScanner) Frame(frame image.Image, at time.Time) (read, confirmed RankRead, ok bool, err error) {
	read, err = s.Read(frame)
	if err != nil {
		return read, RankRead{}, false, err
	}
	confirmed, ok = s.w.observe(at, read)
	return read, confirmed, ok, nil
}

// Grab replays the live timing over recorded frames (cmd/owrank -realtime), with Turn:
// it gets a frame whenever the live widget would take a fast one.
func (s *RankScanner) Grab(frame image.Image, at time.Time) (on bool) {
	if s.q.on {
		s.q.add(s.run, at, frame)
	}
	return s.q.on
}

// Turn reads the next queued frame, or the current one when nothing is queued.
// waiting: fast frames are still to come and none is queued.
func (s *RankScanner) Turn(frame image.Image, at time.Time) (read, confirmed RankRead, ok, busy, waiting bool, err error) {
	shot, queued, busy := s.q.next()
	if busy && !queued {
		return read, confirmed, false, true, true, nil
	}
	cut := shot.cut
	if queued {
		at = shot.at
	} else {
		if run, start := s.q.see(at, frame); start {
			s.run = run
		}
		cut = cutRank(frame)
	}
	if read, err = readRankCut(s.ocr, s.dir, cut); err != nil {
		return read, confirmed, false, busy, false, err
	}
	confirmed, ok = s.w.observe(at, read)
	if s.w.cand.Role != "" {
		s.q.finish(s.run)
	}
	if !s.w.active() {
		s.q.reset()
	}
	return read, confirmed, ok, busy, false, nil
}

// Delay is the live pause before the next frame after read (took: its time).
func (s *RankScanner) Delay(read RankRead, at time.Time, took time.Duration) time.Duration {
	return rankDelay(read, s.w.burst(at), took)
}
