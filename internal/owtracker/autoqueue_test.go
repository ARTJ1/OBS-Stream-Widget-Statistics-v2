package owtracker

import "testing"

func TestAutoQueueFollowsBannerPlace(t *testing.T) {
	for _, on := range []bool{false, true} {
		for _, quick := range []bool{false, true} {
			ft := newRankFlowTracker(t, false)
			var calls []string
			ft.onResult = func(o Outcome) { calls = append(calls, string(o)) }
			ft.SetQueueHandler(func(q bool) {
				if q {
					calls = append(calls, "qp")
				} else {
					calls = append(calls, "comp")
				}
			})
			if ft.QueueAuto() {
				t.Fatal("must be off by default")
			}
			ft.queueOn.Store(on)
			for i := 0; i < flowConfirmFrames; i++ {
				ft.handleRead(BannerRead{Likely: true, Outcome: OutcomeWin, Quick: quick})
			}
			want := []string{"win"}
			if on {
				want = []string{"comp", "win"}
				if quick {
					want[0] = "qp"
				}
			}
			if len(calls) != len(want) || calls[0] != want[0] || calls[len(calls)-1] != "win" {
				t.Errorf("on=%v quick=%v: %v, want %v", on, quick, calls, want)
			}
		}
	}
}

func TestPlacesFollowLiveSwitch(t *testing.T) {
	ft := newRankFlowTracker(t, false)
	quick := false
	if ft.places() != placeScore {
		t.Error("no mode known: want Competitive")
	}
	ft.SetQuickPlay(func() bool { return quick })
	if ft.places() != placeScore {
		t.Error("Competitive chosen: want its place only")
	}
	quick = true
	if ft.places() != placeQuick {
		t.Error("Quick Play chosen: want its place only")
	}
	ft.queueOn.Store(true)
	if ft.places() != placesBoth {
		t.Error("auto queue on: want both")
	}
}

func TestCompetitiveNotCountedInQuickPlay(t *testing.T) {
	ft := newRankFlowTracker(t, true)
	var got []Outcome
	ft.onResult = func(o Outcome) { got = append(got, o) }
	ft.votes.use(placeQuick)
	for i := 0; i < flowConfirmFrames; i++ {
		ft.handleRead(BannerRead{Likely: true, Outcome: OutcomeWin})
	}
	if len(got) != 0 || ft.lastResult != nil || ft.rank.active() {
		t.Fatalf("counted %v, last %v, rank watch %v", got, ft.lastResult, ft.rank.active())
	}
}
