package owtracker

// Auto win/loss counts the mode chosen on the Live page and nothing else. Auto queue
// (alpha, its own switch) counts both modes and switches the widget to the one just
// played, told by the place of the end-of-match word (see quickzone.go).

// SetQuickPlay tells which mode is chosen now: true = Quick Play.
func (t *Tracker) SetQuickPlay(fn func() bool) {
	t.autoMu.Lock()
	t.quickMode = fn
	t.autoMu.Unlock()
}

func (t *Tracker) quickPlay() bool {
	t.autoMu.Lock()
	fn := t.quickMode
	t.autoMu.Unlock()
	return fn != nil && fn()
}

// places is what auto win/loss may count right now.
func (t *Tracker) places() bannerPlaces {
	switch {
	case t.queueOn.Load():
		return placesBoth
	case t.quickPlay():
		return placeQuick
	default:
		return placeScore
	}
}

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
