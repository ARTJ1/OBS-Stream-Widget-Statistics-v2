package owtracker

import (
	"image"
	"sync"
	"time"
)

// A player who clicks through the post-match pages leaves the rank up for 0.1-0.5 s,
// less than one read of a label that is still fading in. So while the Continue button
// is up (about a second before the rank shows, see rank_button.go) frames are taken
// on their own, every rankGrabEvery, and only the two small crops the reader needs
// are queued: reading may take its time and lag behind.
const (
	rankGrabEvery = 100 * time.Millisecond
	rankGrabFor   = 10 * time.Second       // longest run (the player walked away)
	rankGrabGone  = 500 * time.Millisecond // stop this long after the button is gone
	rankGrabMax   = 60                     // queued crops, ~10 MB at most
)

type rankShot struct {
	at  time.Time
	cut rankCut
}

type rankQueue struct {
	mu      sync.Mutex
	run     int // bumped by reset: tells a goroutine of an old run to stop
	on      bool
	began   time.Time
	button  time.Time // last frame with the button
	shots   []rankShot
	waiting bool // the last run ended on rankGrabFor: wait for the button to go
}

// see looks for the button in a frame of the normal loop and tells whether a run of
// fast frames has to start now (run is its number).
func (q *rankQueue) see(now time.Time, frame image.Image) (run int, start bool) {
	up := continueButtonUp(frame)
	q.mu.Lock()
	defer q.mu.Unlock()
	if !up {
		q.waiting = false
	}
	if q.on || !up || q.waiting {
		return q.run, false
	}
	q.run++
	q.on, q.began, q.button = true, now, now
	return q.run, true
}

// add queues a frame of the run and tells whether the run goes on.
func (q *rankQueue) add(run int, now time.Time, frame image.Image) bool {
	up, cut := continueButtonUp(frame), cutRank(frame)
	q.mu.Lock()
	defer q.mu.Unlock()
	if !q.on || run != q.run {
		return false
	}
	if up {
		q.button = now
	}
	q.shots = append(q.shots, rankShot{now, cut})
	if len(q.shots) > rankGrabMax {
		q.shots = q.shots[1:]
	}
	q.waiting = now.Sub(q.began) >= rankGrabFor
	q.on = !q.waiting && now.Sub(q.button) < rankGrabGone
	return q.on
}

// next takes the oldest queued frame. busy: more are queued or still to come.
func (q *rankQueue) next() (s rankShot, ok, busy bool) {
	q.mu.Lock()
	defer q.mu.Unlock()
	if len(q.shots) == 0 {
		return s, false, q.on
	}
	s = q.shots[0]
	q.shots = q.shots[1:]
	return s, true, true
}

// finish ends the run, keeping what is queued (a rank was read: the normal pace will do).
func (q *rankQueue) finish(run int) {
	q.mu.Lock()
	defer q.mu.Unlock()
	if run == q.run && q.on {
		q.on, q.waiting = false, true
	}
}

func (q *rankQueue) current() int {
	q.mu.Lock()
	defer q.mu.Unlock()
	return q.run
}

func (q *rankQueue) reset() {
	q.mu.Lock()
	defer q.mu.Unlock()
	q.run++
	q.on, q.waiting, q.shots = false, false, nil
}

// grabRank takes frames from OBS until the run ends (its own goroutine).
func (t *Tracker) grabRank(run int, fs FrameSource) {
	for {
		began := time.Now()
		img, err := fs(rankFrameWidth)
		if err != nil {
			t.rankShots.finish(run)
			return
		}
		if !t.rankShots.add(run, began, img) {
			return
		}
		if wait := rankGrabEvery - time.Since(began); wait > 0 {
			time.Sleep(wait)
		}
	}
}
