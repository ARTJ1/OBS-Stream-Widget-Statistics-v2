package store

import (
	"os"
	"path/filepath"
	"testing"
	"time"
)

// historyStore is a store whose clock the test moves.
func historyStore(t *testing.T, mode string) (*Store, *time.Time) {
	t.Helper()
	s := newTestStore(t, mode)
	now := time.Date(2026, 12, 29, 20, 0, 0, 0, time.UTC)
	s.now = func() time.Time { return now }
	return s, &now
}

func wantMatch(t *testing.T, m Match, role string, win bool, before, after int) {
	t.Helper()
	if m.Role != role || m.Win != win || m.Before != before || m.After != after {
		t.Fatalf("match = %+v, want %s win=%v %d->%d", m, role, win, before, after)
	}
}

func TestHistorySurvivesResetAndRestart(t *testing.T) {
	s, now := historyStore(t, ModeRolesShared)
	s.SetRole(RoleTank)
	s.SetRank(20)
	s.AddWin()
	*now = now.Add(2 * time.Minute)
	s.RankUp()
	*now = now.Add(20 * time.Minute)
	s.AddLoss()
	s.Reset()
	s, err := New(s.dir)
	if err != nil {
		t.Fatal(err)
	}
	h := s.History(GameOverwatch)
	if len(h) != 2 {
		t.Fatalf("history = %+v", h)
	}
	wantMatch(t, h[0], RoleTank, true, 20, 21)
	wantMatch(t, h[1], RoleTank, false, 21, 21)
	if _, err := os.Stat(filepath.Join(s.dir, historyFile+".tmp")); err == nil {
		t.Fatal("temp file left behind")
	}
}

func TestHistoryUndo(t *testing.T) {
	s, now := historyStore(t, ModeClassic)
	s.AddWin()
	*now = now.Add(20 * time.Hour)
	s.SubWin() // turning yesterday's counter down keeps yesterday's match
	if n := len(s.History(GameOverwatch)); n != 1 {
		t.Fatalf("old match dropped, %d left", n)
	}
	s.AddWin()
	s.AddLoss()
	s.SubWin()
	s.SubWin() // the counter is at 0: nothing to take back
	h := s.History(GameOverwatch)
	if len(h) != 2 || !h[0].Win || h[1].Win {
		t.Fatalf("history = %+v", h)
	}
	if !s.DeleteMatch(h[1].Time) || s.DeleteMatch(h[1].Time) || len(s.History(GameOverwatch)) != 1 {
		t.Fatal("DeleteMatch")
	}
}

func TestHistoryAutoRankRole(t *testing.T) {
	// Shared mode with Tank selected, but Damage was played.
	s, _ := historyStore(t, ModeRolesShared)
	s.SetRole(RoleDamage)
	s.SetRank(24)
	s.SetRole(RoleTank)
	s.AddWin()
	s.SetAutoRank(RoleDamage, 25)
	wantMatch(t, s.History(GameOverwatch)[0], RoleDamage, true, 24, 25)

	// Classic keeps one rank for all roles: before = the last rank of the same role.
	s, now := historyStore(t, ModeClassic)
	for _, x := range []struct {
		role string
		rank int
	}{{RoleTank, 18}, {RoleSupport, 30}, {RoleTank, 19}} {
		*now = now.Add(15 * time.Minute)
		s.AddWin()
		*now = now.Add(time.Minute)
		s.SetAutoRank(x.role, x.rank)
	}
	h := s.History(GameOverwatch)
	wantMatch(t, h[0], RoleTank, true, 18, 18)
	wantMatch(t, h[1], RoleSupport, true, 30, 30)
	wantMatch(t, h[2], RoleTank, true, 18, 19)

	// Rotate: the role is unknown until the game shows it. Open queue has no widget rank.
	s, _ = historyStore(t, ModeRolesRotate)
	s.AddLoss()
	wantMatch(t, s.History(GameOverwatch)[0], "", false, NoRank, NoRank)
	s.SetAutoRank(AutoRoleOpen, 12)
	wantMatch(t, s.History(GameOverwatch)[0], AutoRoleOpen, false, 12, 12)
}

func TestHistoryTypedRankIsNotProgress(t *testing.T) {
	s, now := historyStore(t, ModeRolesShared)
	s.SetRole(RoleTank)
	s.AddWin() // the rank was never set: the widget still says Bronze 5
	*now = now.Add(15 * time.Minute)
	s.AddWin()
	s.SetRank(24)
	*now = now.Add(2 * time.Hour)
	s.SetRank(20) // corrected long after a match
	s.AddLoss()
	h := s.History(GameOverwatch)
	wantMatch(t, h[0], RoleTank, true, 24, 24)
	wantMatch(t, h[1], RoleTank, true, 24, 24)
	wantMatch(t, h[2], RoleTank, false, 20, 20)

	// Rank reset on the widget, a match before the new one is read: no fake drop.
	s.SetRank(0)
	*now = now.Add(time.Hour)
	s.AddWin()
	wantMatch(t, s.History(GameOverwatch)[3], RoleTank, true, 20, 20)

	// A real Bronze 5 stays Bronze 5.
	s, now = historyStore(t, ModeRolesShared)
	s.AddLoss()
	*now = now.Add(15 * time.Minute)
	s.AddWin()
	s.RankUp()
	h = s.History(GameOverwatch)
	wantMatch(t, h[0], s.state.Role, false, 0, 0)
	wantMatch(t, h[1], s.state.Role, true, 0, 1)
}

func TestHistoryQueuesAndGames(t *testing.T) {
	s, _ := historyStore(t, ModeRolesShared)
	s.SetQueue(QueueQuick)
	s.AddWin()
	s.RankUp() // must not touch the Quick Play match
	h := s.History(GameOverwatch)
	if len(h) != 1 || h[0].Queue != QueueQuick {
		t.Fatalf("history = %+v", h)
	}
	wantMatch(t, h[0], "", true, NoRank, NoRank)
	s.SetQueue(QueueComp)
	s.SetGame(GameApex)
	s.AddWin()
	if len(s.History(GameApex)) != 1 || len(s.History(GameOverwatch)) != 1 {
		t.Fatal("games mixed up")
	}
}

func TestHistoryBrokenFileIsKept(t *testing.T) {
	dir := t.TempDir()
	os.WriteFile(filepath.Join(dir, historyFile), []byte("[{oops"), 0o644)
	s, err := New(dir)
	if err != nil {
		t.Fatal(err)
	}
	s.AddWin()
	if b, _ := os.ReadFile(filepath.Join(dir, "history-broken.json")); string(b) != "[{oops" {
		t.Fatalf("broken file lost: %q", b)
	}
	if len(s.History(GameOverwatch)) != 1 {
		t.Fatal("new history not started")
	}
}
