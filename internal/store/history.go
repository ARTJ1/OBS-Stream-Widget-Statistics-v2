package store

import (
	"encoding/json"
	"errors"
	"io/fs"
	"log"
	"os"
	"path/filepath"
	"time"
)

// Match history for the Progress page: every counted match with the rank before and
// after it. It outlives counter resets and restarts (history.json).

// NoRank marks a match with no rank to show (Quick Play, or a role nobody knows).
const NoRank = -1

// Match is one counted match. Time (Unix ms) is also its id.
type Match struct {
	Time   int64  `json:"t"`
	Game   string `json:"g"`
	Queue  string `json:"q"`
	Role   string `json:"r,omitempty"` // "" = not known
	Win    bool   `json:"w"`
	Before int    `json:"b"`
	After  int    `json:"a"`
}

const (
	historyFile = "history.json"
	// A win or loss taken back this soon was a mistake; later it is only the counter
	// being turned down (say, before a new stream).
	historyUndoAge = time.Hour
	// A rank set this soon after a match is that match's result.
	historyRankAge = 30 * time.Minute
	// One match moves the rank less than this; a bigger step is a rank being typed in.
	historyMaxStep = 3
)

func (s *Store) loadHistory() {
	path := filepath.Join(s.dir, historyFile)
	b, err := os.ReadFile(path)
	if err == nil {
		err = json.Unmarshal(b, &s.history)
	}
	if err == nil || errors.Is(err, fs.ErrNotExist) {
		return
	}
	// Never write over months of matches that could not be read.
	log.Printf("history: %v (kept as history-broken.json)", err)
	s.history = nil
	_ = os.Rename(path, filepath.Join(s.dir, "history-broken.json"))
}

// saveHistory writes a new file and swaps it in, so a crash cannot cut it short.
// A failure is only logged: counting a match matters more.
func (s *Store) saveHistory() {
	b, err := json.Marshal(s.history)
	path := filepath.Join(s.dir, historyFile)
	if err == nil {
		err = os.WriteFile(path+".tmp", b, 0o644)
	}
	if err == nil {
		err = os.Rename(path+".tmp", path)
	}
	if err != nil {
		log.Printf("history: save: %v", err)
	}
}

func (s *Store) historyQueue() string {
	if s.quick() {
		return QueueQuick
	}
	return QueueComp
}

// rankOf is the stored rank of a role ("" = the single rank of classic mode).
func (s *Store) rankOf(role string) int {
	if role == "" {
		return s.state.Rank
	}
	return s.getRole(role).Rank
}

func (s *Store) addMatch(win bool) {
	m := Match{Time: s.now().UnixMilli(), Game: s.state.Game, Queue: s.historyQueue(), Win: win, Before: NoRank}
	if n := len(s.history); n > 0 && m.Time <= s.history[n-1].Time {
		m.Time = s.history[n-1].Time + 1
	}
	if m.Queue == QueueComp {
		switch s.state.Mode {
		case ModeRolesShared, ModeRolesSplit:
			m.Role = s.state.Role
			m.Before = s.rankOf(m.Role)
		case ModeRolesRotate:
			// The role shown is just the next in the cycle, not the one played.
		default:
			m.Before = s.rankOf("")
		}
	}
	m.After = m.Before
	s.history = append(s.history, m)
	s.saveHistory()
}

// undoMatch removes the latest match with this result, if it was counted just now.
func (s *Store) undoMatch(win bool) {
	since := s.now().Add(-historyUndoAge).UnixMilli()
	for i := len(s.history) - 1; i >= 0 && s.history[i].Time >= since; i-- {
		m := s.history[i]
		if m.Win == win && m.Game == s.state.Game && m.Queue == s.historyQueue() {
			s.history = append(s.history[:i], s.history[i+1:]...)
			s.saveHistory()
			return
		}
	}
}

// lastComp is the latest Competitive match if it ended within historyRankAge.
func (s *Store) lastComp() *Match {
	if n := len(s.history); n > 0 {
		m := &s.history[n-1]
		if m.Game == s.state.Game && m.Queue == QueueComp && m.Time >= s.now().Add(-historyRankAge).UnixMilli() {
			return m
		}
	}
	return nil
}

// noteRank gives the match just played the rank set by hand for role after it.
func (s *Store) noteRank(role string, old int) {
	m := s.lastComp()
	if m == nil {
		return
	}
	if m.Role == "" && role != "" {
		m.Role, m.Before = role, old // rotate mode: now the role is known
	}
	if m.Role != role {
		return
	}
	m.After = s.rankOf(role)
	s.saveHistory()
}

// noteAutoRank does the same for a rank read from the game, which also tells the role
// really played, whatever the widget shows. prior is that role's rank in the widget
// before the read (NoRank when the widget keeps none for it).
func (s *Store) noteAutoRank(role string, rank, prior int) {
	m := s.lastComp()
	if m == nil {
		return
	}
	if prior == NoRank {
		prior = rank
		for i := len(s.history) - 2; i >= 0; i-- {
			if h := s.history[i]; h.Game == m.Game && h.Queue == QueueComp && h.Role == role {
				prior = h.After
				break
			}
		}
	}
	m.Role, m.Before, m.After = role, prior, rank
	s.saveHistory()
}

// History returns the matches of a game, oldest first, ready to draw: a rank typed in
// is not shown as progress made in one match.
func (s *Store) History(game string) []Match {
	s.mu.RLock()
	defer s.mu.RUnlock()
	out := []Match{}
	for _, m := range s.history {
		if m.Game == game {
			out = append(out, m)
		}
	}
	top := topStart(game)
	typed := func(a, b int) bool {
		return a < top && b < top && (a-b > historyMaxStep || b-a > historyMaxStep)
	}
	for i := range out {
		m := &out[i]
		switch {
		case m.Before == NoRank || !typed(m.Before, m.After):
		case m.After == 0: // reset right after the match
			m.After = m.Before
		default:
			m.Before = m.After
		}
	}
	// A rank that was reset, or never set, leaves matches at the widget's default (0)
	// until the real one is known. Next to a far rank they take that rank instead:
	// the one before them, else the one after.
	near := map[string]int{}
	fill := func(m *Match) {
		if r, ok := near[m.Role]; ok && m.Before == 0 && m.After == 0 && typed(0, r) {
			m.Before, m.After = r, r
		}
	}
	for i := range out {
		if m := &out[i]; m.Before != NoRank {
			fill(m)
			near[m.Role] = m.After
		}
	}
	clear(near)
	for i := len(out) - 1; i >= 0; i-- {
		if m := &out[i]; m.Before != NoRank {
			fill(m)
			near[m.Role] = m.Before
		}
	}
	return out
}

// DeleteMatch removes one match from the history; the counters stay as they are.
func (s *Store) DeleteMatch(id int64) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	for i, m := range s.history {
		if m.Time == id {
			s.history = append(s.history[:i], s.history[i+1:]...)
			s.saveHistory()
			return true
		}
	}
	return false
}

// topStart is the first rank index past the tiers with divisions.
func topStart(game string) int {
	if game == GameApex {
		return 7 * 4
	}
	return autoRankTop500
}
