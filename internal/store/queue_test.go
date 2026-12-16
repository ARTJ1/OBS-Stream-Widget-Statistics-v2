package store

import (
	"reflect"
	"testing"
)

func TestQuickPlayKeepsItsOwnCounts(t *testing.T) {
	s := newTestStore(t, ModeRolesSplit)
	s.AddWin()
	s.AddLoss()
	comp := s.Snapshot().View

	snap, err := s.CycleQueue()
	if err != nil {
		t.Fatal(err)
	}
	if snap.View.Queue != QueueQuick || snap.View.Wins != 0 || snap.View.Losses != 0 || len(snap.View.Recent) != 0 {
		t.Fatalf("fresh quick play view = %+v", snap.View)
	}
	s.AddWin()
	s.AddWin()
	s.SubWin()
	snap, _ = s.AddLoss()
	if snap.View.Wins != 1 || snap.View.Losses != 1 || !reflect.DeepEqual(snap.View.Recent, []string{"w", "l"}) {
		t.Fatalf("quick play view = %+v", snap.View)
	}
	if rs := snap.State.Roles[snap.State.Role]; rs.Wins != comp.Wins || rs.Losses != comp.Losses {
		t.Fatalf("quick play touched competitive role counts: %+v", rs)
	}

	// Reset in Quick Play clears Quick Play only.
	snap, _ = s.Reset()
	if snap.View.Wins != 0 || snap.View.Losses != 0 {
		t.Fatalf("quick play after reset = %+v", snap.View)
	}
	snap, _ = s.SetQueue(QueueComp)
	if snap.View.Wins != comp.Wins || snap.View.Losses != comp.Losses || !reflect.DeepEqual(snap.View.Recent, comp.Recent) {
		t.Fatalf("competitive after quick play = %+v, want %+v", snap.View, comp)
	}
}

func TestQuickPlayPerGame(t *testing.T) {
	s := newTestStore(t, ModeClassic)
	s.SetQueue(QueueQuick)
	s.AddWin()
	snap, _ := s.SetGame(GameApex)
	if snap.View.Queue != QueueQuick || snap.View.Wins != 0 {
		t.Fatalf("apex quick play = %+v", snap.View)
	}
	snap, _ = s.SetGame(GameOverwatch)
	if snap.View.Wins != 1 {
		t.Fatalf("overwatch quick play wins = %d, want 1", snap.View.Wins)
	}
	if _, err := s.SetQueue("ranked"); err == nil {
		t.Fatal("unknown queue accepted")
	}
}

func TestOldStateIsCompetitive(t *testing.T) {
	s := newTestStore(t, ModeClassic)
	st := s.State()
	st.Queue = ""
	snap, _ := s.SetState(st)
	if snap.State.Queue != QueueComp || snap.View.Queue != QueueComp {
		t.Fatalf("queue = %q / %q, want comp", snap.State.Queue, snap.View.Queue)
	}
}
