package owtracker

// Auto queue (alpha): switches the widget between Competitive and Quick Play by the
// place of the end-of-match word (see quickzone.go). It runs only when a match is
// counted and only when its own switch is on; otherwise the mode is the streamer's.

// SetQueueHandler sets what a counted match does with the mode. It is called
// before the result handler.
func (t *Tracker) SetQueueHandler(fn func(quick bool)) { t.onQueue = fn }

// SetQueueAuto turns auto queue on or off (persisted in auto.json).
func (t *Tracker) SetQueueAuto(on bool) {
	t.queueOn.Store(on)
	t.saveAutoConfig()
}

func (t *Tracker) QueueAuto() bool { return t.queueOn.Load() }

func (t *Tracker) followQueue(quick bool) {
	if t.queueOn.Load() && t.onQueue != nil {
		t.onQueue(quick)
	}
}
