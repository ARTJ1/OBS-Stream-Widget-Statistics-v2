package owtracker

import (
	"image"
	"log"
	"path/filepath"
	"time"
)

// Live auto rank (alpha): runs after a counted win/loss, during the post-match
// cooldown and for as long as the progress screen stays up after it, while the
// banner detector captures nothing.

// rankFrameWidth: OBS frame width for the reader (crops are rescaled for OCR).
const rankFrameWidth = 1280

// rankOBSRetry is the pause after a failed OBS frame during the watch.
const rankOBSRetry = time.Second

// RankResult is the last rank the reader confirmed, shown in the admin panel.
type RankResult struct {
	RankRead
	At time.Time `json:"at"`
}

// SetRankHandler receives every confirmed rank (not called in dry run).
func (t *Tracker) SetRankHandler(fn func(RankRead)) {
	t.autoMu.Lock()
	t.onRank = fn
	t.autoMu.Unlock()
}

// SetRankPrior gives the rank stored for a role before the match (a widget
// ladder index; ok false when unknown): the reader then expects that rank or
// its neighbour in the match result's direction.
func (t *Tracker) SetRankPrior(fn func(role string) (int, bool)) {
	t.autoMu.Lock()
	t.rankPrior = fn
	t.autoMu.Unlock()
}

func (t *Tracker) getRankPrior() func(role string) (int, bool) {
	t.autoMu.Lock()
	defer t.autoMu.Unlock()
	return t.rankPrior
}

// SetRankAuto turns auto rank on or off (persisted in auto.json).
func (t *Tracker) SetRankAuto(on bool) {
	t.rankOn.Store(on)
	t.saveAutoConfig()
	if !on {
		t.setRankWatching(false)
	}
}

func (t *Tracker) RankAuto() bool { return t.rankOn.Load() }

func (t *Tracker) setRankWatching(on bool) {
	t.autoMu.Lock()
	t.rankWatching = on
	t.autoMu.Unlock()
}

// rankTick reads one frame for the progress screen and returns the next delay.
func (t *Tracker) rankTick(gameForeground bool, now time.Time) time.Duration {
	var cut rankCut
	shot, queued, busy := t.rankShots.next()
	switch {
	case queued:
		now, cut = shot.at, shot.cut // the time it was on screen, not now
	case busy:
		return rankMinPause // the next fast frame is on its way
	default:
		img, via, err := t.fullFrame(gameForeground, now)
		if err != nil {
			t.feedRank(now, RankRead{})
			t.endRankWatch()
			return rankPoll
		}
		t.captureVia.Store(via)
		if run, start := t.rankShots.see(now, img); start && via == "obs" {
			go t.grabRank(run, t.getFrameSource())
		} else if start {
			t.rankShots.finish(run) // screen capture: the normal loop only
		}
		cut = cutRank(img)
	}
	began := time.Now()
	r, err := t.readRankCut(cut)
	if err != nil {
		log.Printf("owtracker: rank read: %v", err)
	}
	if r.Role != "" {
		log.Printf("owtracker: rank screen role=%s tier=%s div=%d text=%q", r.Role, r.Tier, r.Division, r.RankText)
	}
	t.feedRank(now, r)
	if t.rank.cand.Role != "" {
		t.rankShots.finish(t.rankShots.current()) // read twice: no hurry any more
	}
	t.endRankWatch()
	if busy {
		return 0 // read on: more frames are queued
	}
	return rankDelay(r, t.rank.burst(now), time.Since(began))
}

// endRankWatch cleans up once the watch is over.
func (t *Tracker) endRankWatch() {
	if !t.rank.active() {
		t.rankShots.reset()
		t.setRankWatching(false)
	}
}

// rankDelay is the pause before the next frame: a fixed frame rate (players
// who click Continue at once leave the screen up for a second or two), and
// right away in the first moments of the screen while the label is not read
// (fading in, or a player leaving the match shows it for a fraction of a second).
func rankDelay(r RankRead, burst bool, took time.Duration) time.Duration {
	if burst && r.Role != "" && !r.Valid() {
		return rankMinPause
	}
	if wait := rankPoll - took; wait > rankMinPause {
		return wait
	}
	return rankMinPause
}

// readRankCut runs the reader (tests swap in a fake through t.rankReader).
func (t *Tracker) readRankCut(cut rankCut) (RankRead, error) {
	if t.rankReader != nil {
		return t.rankReader(cut)
	}
	return readRankCut(t.ocr, filepath.Join(t.dataDir, ".ocr"), cut)
}

// feedRank passes a read to the watch and applies a confirmed rank.
func (t *Tracker) feedRank(now time.Time, r RankRead) {
	if r.Role != "" && t.rank.active() {
		t.rankSeen = r
	}
	conf, ok := t.rank.observe(now, r)
	if !ok {
		if !t.rank.active() && t.rankSeen.Role != "" {
			// The screen was there but the rank never read: show what OCR saw.
			log.Printf("owtracker: rank unreadable role=%q label=%q", t.rankSeen.RoleText, t.rankSeen.RankText)
			t.autoMu.Lock()
			t.lastRankMiss = &RankResult{RankRead: t.rankSeen, At: now}
			t.autoMu.Unlock()
			t.rankSeen = RankRead{}
		}
		return
	}
	t.rankSeen = RankRead{}
	log.Printf("owtracker: RANK %s %s %d", conf.Role, conf.Tier, conf.Division)
	t.autoMu.Lock()
	t.lastRankMiss = nil
	t.lastRank = &RankResult{RankRead: conf, At: now}
	fn := t.onRank
	t.autoMu.Unlock()
	if fn != nil && !t.dryRun.Load() {
		fn(conf)
	}
}

// fullFrame is the whole game picture: from OBS (preferred) or the game window.
func (t *Tracker) fullFrame(gameForeground bool, now time.Time) (image.Image, string, error) {
	if fs := t.getFrameSource(); fs != nil && !now.Before(t.obsRetryAt) {
		img, err := fs(rankFrameWidth)
		if err == nil {
			return img, "obs", nil
		}
		// One failed frame must not cost the rank: the screen may be up for a second.
		t.obsRetryAt = now.Add(rankOBSRetry)
	}
	if !gameForeground {
		return nil, "", ErrGameNotVisible
	}
	x, y, w, h, ok := overwatchClientBounds()
	if !ok {
		return nil, "", ErrGameNotVisible
	}
	img, err := captureRegion(x, y, w, h)
	return img, "screen", err
}
