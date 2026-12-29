package server

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"io/fs"
	"log"
	"math"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/ARTJ1/OBS-Stream-Widget-Statistics-v2/internal/deck"
	"github.com/ARTJ1/OBS-Stream-Widget-Statistics-v2/internal/hub"
	"github.com/ARTJ1/OBS-Stream-Widget-Statistics-v2/internal/obsbridge"
	"github.com/ARTJ1/OBS-Stream-Widget-Statistics-v2/internal/owtracker"
	"github.com/ARTJ1/OBS-Stream-Widget-Statistics-v2/internal/runtimeinfo"
	"github.com/ARTJ1/OBS-Stream-Widget-Statistics-v2/internal/skins"
	"github.com/ARTJ1/OBS-Stream-Widget-Statistics-v2/internal/store"
	"github.com/ARTJ1/OBS-Stream-Widget-Statistics-v2/internal/update"
	"github.com/ARTJ1/OBS-Stream-Widget-Statistics-v2/internal/version"
	"github.com/gorilla/websocket"
)

type Server struct {
	Store     *store.Store
	Skins     *skins.Store
	Hub       *hub.Hub
	OBS       *obsbridge.Bridge
	Watch     *obsbridge.Watcher
	Runtime   runtimeinfo.Info
	WebFS     fs.FS
	Updater   *update.Checker
	UpdateJob *update.Job
	OnQuit    func()
	Auto      *owtracker.Tracker
	mux       *http.ServeMux

	// Last auto win/loss, so auto rank can move it to the role actually played.
	autoMu      sync.Mutex
	autoOutcome string
	autoRole    string
	autoAt      time.Time

	results resultsPopup // progress.go
}

func New(st *store.Store, skinStore *skins.Store, h *hub.Hub, obs *obsbridge.Bridge, info runtimeinfo.Info, webFS fs.FS, updater *update.Checker) *Server {
	s := &Server{Store: st, Skins: skinStore, Hub: h, OBS: obs, Runtime: info, WebFS: webFS, Updater: updater, UpdateJob: update.NewJob(st.Dir()), mux: http.NewServeMux()}
	if obs != nil {
		s.Watch = obsbridge.NewWatcher(obs, s.foldStretch)
	}
	s.syncOBSFromSettings()
	s.routes()
	return s
}

func (s *Server) syncOBSFromSettings() {
	cfg := s.Store.Settings()
	s.OBS.Configure(obsbridge.Config{
		Host:       cfg.ObsHost,
		Port:       cfg.ObsPort,
		Password:   cfg.ObsPassword,
		Scene:      cfg.ObsScene,
		SourceName: cfg.ObsSourceName,
	})
}

// RefreshOBSOverlay pushes the current versioned overlay URL into OBS and reloads the Browser Source.
// Safe to call on startup after an auto-update so streamers pick up new ranks/assets without manual clicks.
func (s *Server) RefreshOBSOverlay() {
	if s.OBS == nil {
		return
	}
	s.syncOBSFromSettings()
	cfg := s.Store.Settings()
	if cfg.ObsScene == "" {
		return
	}
	if err := s.OBS.Connect(); err != nil {
		return
	}
	s.OBS.HidePopup() // left over if the app was closed while results were up
	_, _ = s.OBS.EnsureOnScene(cfg.ObsScene, s.Runtime.OverlayURL)
}

// WatchOBS keeps the Browser Source fitted to the widget and sharp; blocks until ctx ends.
func (s *Server) WatchOBS(ctx context.Context) {
	if s.Watch != nil {
		s.Watch.Run(ctx)
	}
}

// foldStretch takes a stretch made in OBS into the widget scale and returns
// the factor actually applied (limits can cut it short).
func (s *Server) foldStretch(factor float64) float64 {
	cfg := s.Store.Settings()
	cur := store.ClampScale(cfg.Scale)
	next := store.ClampScale(int(math.Round(float64(cur) * factor)))
	if next == cur {
		return 1
	}
	cfg.Scale = next
	snap, err := s.Store.UpdateSettings(cfg)
	if err != nil {
		return 1
	}
	s.Hub.Broadcast("settings", snap)
	return float64(next) / float64(cur)
}

// overlaySize: the overlay in OBS reports how much room the widget needs.
func (s *Server) overlaySize(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	var body struct {
		Width  int  `json:"width"`
		Height int  `json:"height"`
		Exact  bool `json:"exact"` // the look changed: fit exactly (else only grow)
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 4096)).Decode(&body); err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	if body.Width < 16 || body.Height < 16 || body.Width > 7680 || body.Height > 4320 {
		http.Error(w, "size out of range", http.StatusBadRequest)
		return
	}
	if s.OBS != nil {
		s.OBS.SetSizeHint(body.Width, body.Height)
	}
	// Synchronous: the overlay waits for OBS to take the size before it shows again.
	if s.Watch != nil {
		s.Watch.SetSize(body.Width, body.Height, body.Exact)
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) Handler() http.Handler {
	return s.cors(s.mux)
}

func (s *Server) Serve(ln net.Listener) error {
	return http.Serve(ln, s.Handler())
}

func (s *Server) routes() {
	s.mux.HandleFunc("/api/win", s.storeActionWithLearn(s.Store.AddWin, "win", "win"))
	s.mux.HandleFunc("/api/win/down", s.methodAction(s.Store.SubWin, "win"))
	s.mux.HandleFunc("/api/loss", s.storeActionWithLearn(s.Store.AddLoss, "loss", "loss"))
	s.mux.HandleFunc("/api/loss/down", s.methodAction(s.Store.SubLoss, "loss"))
	s.mux.HandleFunc("/api/rank/up", s.rankUpHandler)
	s.mux.HandleFunc("/api/rank/down", s.rankDownHandler)
	s.mux.HandleFunc("/api/rank/set", s.setRank)
	s.mux.HandleFunc("/api/reset", s.methodAction(s.Store.Reset, "reset"))
	s.mux.HandleFunc("/api/mode/next", s.methodAction(s.Store.CycleMode, "mode"))
	s.mux.HandleFunc("/api/role/next", s.methodAction(s.Store.CycleRole, "role"))
	s.mux.HandleFunc("/api/game/next", s.methodAction(s.Store.CycleGame, "game"))
	s.mux.HandleFunc("/api/game", s.gameHandler)
	s.mux.HandleFunc("/api/queue/next", s.methodAction(s.Store.CycleQueue, "queue"))
	s.mux.HandleFunc("/api/queue", s.queueHandler)
	s.mux.HandleFunc("/api/mode", s.modeHandler)
	s.mux.HandleFunc("/api/role", s.roleHandler)
	s.mux.HandleFunc("/api/role-cycle", s.roleCycleHandler)
	s.mux.HandleFunc("/api/state", s.stateHandler)
	s.mux.HandleFunc("/api/settings", s.settings)
	s.mux.HandleFunc("/api/runtime", s.getRuntime)
	s.mux.HandleFunc("/api/snapshot", s.getSnapshot)
	s.mux.HandleFunc("/api/deck/state", s.getDeckState)
	s.mux.HandleFunc("/api/obs/status", s.obsStatus)
	s.mux.HandleFunc("/api/obs/connect", s.obsConnect)
	s.mux.HandleFunc("/api/obs/disconnect", s.obsDisconnect)
	s.mux.HandleFunc("/api/obs/scenes", s.obsScenes)
	s.mux.HandleFunc("/api/obs/ensure", s.obsEnsure)
	s.mux.HandleFunc("/api/overlay/size", s.overlaySize)
	s.mux.HandleFunc("/api/upload/bg", s.uploadBg)
	s.mux.HandleFunc("/api/fonts", s.fontsHandler)
	s.mux.HandleFunc("/api/skins", s.customSkins)
	s.mux.HandleFunc("/api/show", s.showOverlay)
	s.mux.HandleFunc("/api/history", s.history)
	s.mux.HandleFunc("/api/results/show", s.resultsShow)
	s.mux.HandleFunc("/results/", s.resultsPage)
	s.mux.HandleFunc("/api/version", s.getVersion)
	s.mux.HandleFunc("/api/update/check", s.updateCheck)
	s.mux.HandleFunc("/api/update/apply", s.updateApply)
	s.mux.HandleFunc("/api/update/status", s.updateStatus)
	s.mux.HandleFunc("/api/automation/toggle", s.automationToggle)
	s.mux.HandleFunc("/api/automation/rank", s.automationRank)
	s.mux.HandleFunc("/api/automation/queue", s.automationQueue)
	s.mux.HandleFunc("/api/automation/status", s.automationStatus)
	s.mux.HandleFunc("/api/automation/capture", s.automationCapture)
	s.mux.HandleFunc("/api/automation/zone", s.automationZone)
	s.mux.HandleFunc("/api/automation/swap", s.automationSwapTemplates)
	s.mux.HandleFunc("/api/automation/reset-defaults", s.automationResetDefaults)
	s.mux.HandleFunc("/api/automation/template", s.automationTemplateImage)
	s.mux.HandleFunc("/api/automation/preview", s.automationPreview)
	s.mux.HandleFunc("/api/automation/preview/status", s.automationPreviewStatus)
	s.mux.HandleFunc("/api/automation/debug", s.automationDebug)
	s.mux.HandleFunc("/api/automation/debug/probe", s.automationDebugProbe)
	s.mux.HandleFunc("/api/automation/debug/test", s.automationDebugTest)
	s.mux.HandleFunc("/api/automation/debug/log", s.automationDebugLog)
	s.mux.HandleFunc("/api/automation/debug/clear", s.automationDebugClear)
	s.mux.HandleFunc("/api/automation/debug/train", s.automationDebugTrain)
	s.mux.HandleFunc("/ws", s.ws)
	s.mux.HandleFunc("/health", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
	})

	overlayFS, err := fs.Sub(s.WebFS, "overlay")
	if err == nil {
		s.mux.Handle("/overlay/", http.StripPrefix("/overlay/", http.FileServer(http.FS(overlayFS))))
	}
	adminFS, err := fs.Sub(s.WebFS, "admin")
	if err == nil {
		s.mux.Handle("/admin/", http.StripPrefix("/admin/", http.FileServer(http.FS(adminFS))))
	}
	uploadsDir := filepath.Join(s.Store.Dir(), "uploads")
	_ = os.MkdirAll(uploadsDir, 0o755)
	s.mux.Handle("/uploads/", http.StripPrefix("/uploads/", http.FileServer(http.Dir(uploadsDir))))
	s.mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/" {
			http.Redirect(w, r, "/admin/", http.StatusFound)
			return
		}
		http.NotFound(w, r)
	})
}

type actionFn func() (store.Snapshot, error)

func (s *Server) methodAction(fn actionFn, msgType string) http.HandlerFunc {
	return s.storeActionWithLearn(fn, msgType, "")
}

func (s *Server) storeActionWithLearn(fn actionFn, msgType, learnLabel string) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet && r.Method != http.MethodPost {
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return
		}
		if learnLabel != "" && s.Auto != nil {
			s.Auto.LearnFromManual(learnLabel)
		}
		snap, err := fn()
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		s.Hub.Broadcast(msgType, snap)
		writeJSON(w, http.StatusOK, snap)
	}
}

// ApplyHotkey runs the same mutations as /api/* for the OBS file-drop hotkey path
// (no HTTP / no console from Lua).
func (s *Server) ApplyHotkey(name string) {
	s.applyHotkey(name, true)
}

// ApplyHotkeyFromAuto is used by owtracker automation (no manual ML learn — auto path already saved).
func (s *Server) ApplyHotkeyFromAuto(name string) {
	s.autoMu.Lock()
	s.autoOutcome, s.autoRole, s.autoAt = name, s.Store.State().Role, time.Now()
	s.autoMu.Unlock()
	s.applyHotkey(name, false)
}

// ApplyAutoQueue sets Competitive / Quick Play from a counted match (auto queue, alpha).
func (s *Server) ApplyAutoQueue(quick bool) {
	st := s.Store.State()
	queue := store.QueueComp
	if quick {
		queue = store.QueueQuick
	}
	if st.Game != store.GameOverwatch || st.Queue == queue {
		return
	}
	snap, err := s.Store.SetQueue(queue)
	if err != nil {
		log.Printf("auto queue: %v", err)
		return
	}
	log.Printf("auto queue: switched to %s", queue)
	s.Hub.Broadcast("queue", snap)
}

// autoRankResultAge: a rank read this soon after an auto win/loss belongs to that match.
const autoRankResultAge = 5 * time.Minute

// ApplyAutoRank stores a rank read from the post-match screen (auto rank, alpha).
func (s *Server) ApplyAutoRank(r owtracker.RankRead) {
	if s.Store.State().Game != store.GameOverwatch {
		return
	}
	s.autoMu.Lock()
	outcome, from, at := s.autoOutcome, s.autoRole, s.autoAt
	s.autoOutcome = "" // move a result at most once
	s.autoMu.Unlock()
	if outcome != "" && time.Since(at) < autoRankResultAge {
		if _, moved, err := s.Store.MoveRoleResult(from, r.Role, outcome); err != nil {
			log.Printf("auto rank: move %s %s->%s: %v", outcome, from, r.Role, err)
		} else if moved {
			log.Printf("auto rank: moved %s from %s to %s (role played)", outcome, from, r.Role)
		}
	}
	snap, old, applied, err := s.Store.SetAutoRank(r.Role, r.Rank)
	if err != nil {
		log.Printf("auto rank: %v", err)
		return
	}
	if !applied {
		log.Printf("auto rank: %s %s %d not used in mode %s", r.Role, r.Tier, r.Division, snap.State.Mode)
		return
	}
	log.Printf("auto rank: %s %s %d (rank %d -> %d)", r.Role, r.Tier, r.Division, old, r.Rank)
	s.Hub.Broadcast("rank", snap)
}

func (s *Server) applyHotkey(name string, learnManual bool) {
	name = strings.ToLower(strings.TrimSpace(name))
	var snap store.Snapshot
	var err error
	var msgType string

	switch {
	case name == "win":
		if learnManual && s.Auto != nil {
			s.Auto.LearnFromManual("win")
		}
		snap, err = s.Store.AddWin()
		msgType = "win"
	case name == "win_down":
		snap, err = s.Store.SubWin()
		msgType = "win"
	case name == "loss":
		if learnManual && s.Auto != nil {
			s.Auto.LearnFromManual("loss")
		}
		snap, err = s.Store.AddLoss()
		msgType = "loss"
	case name == "loss_down":
		snap, err = s.Store.SubLoss()
		msgType = "loss"
	case name == "rank_up":
		snap, err = s.Store.RankUp()
		msgType = "rank"
	case name == "rank_down":
		snap, err = s.Store.RankDown()
		msgType = "rank"
	case strings.HasPrefix(name, "rank_up_"):
		snap, err = s.Store.RankUpRole(strings.TrimPrefix(name, "rank_up_"))
		msgType = "rank"
	case strings.HasPrefix(name, "rank_down_"):
		snap, err = s.Store.RankDownRole(strings.TrimPrefix(name, "rank_down_"))
		msgType = "rank"
	case name == "reset":
		snap, err = s.Store.Reset()
		msgType = "reset"
	case name == "mode_next" || name == "mode":
		snap, err = s.Store.CycleMode()
		msgType = "mode"
	case name == "role_next" || name == "role":
		snap, err = s.Store.CycleRole()
		msgType = "role"
	case name == "game_next" || name == "game":
		snap, err = s.Store.CycleGame()
		msgType = "game"
	case name == "queue_next" || name == "queue":
		snap, err = s.Store.CycleQueue()
		msgType = "queue"
	default:
		return
	}
	if err != nil {
		log.Printf("hotkey %s: %v", name, err)
		return
	}
	s.Hub.Broadcast(msgType, snap)
}

func (s *Server) rankUpHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet && r.Method != http.MethodPost {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	role := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("role")))
	var snap store.Snapshot
	var err error
	if role != "" {
		snap, err = s.Store.RankUpRole(role)
	} else {
		snap, err = s.Store.RankUp()
	}
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	s.Hub.Broadcast("rank", snap)
	writeJSON(w, http.StatusOK, snap)
}

func (s *Server) rankDownHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet && r.Method != http.MethodPost {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	role := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("role")))
	var snap store.Snapshot
	var err error
	if role != "" {
		snap, err = s.Store.RankDownRole(role)
	} else {
		snap, err = s.Store.RankDown()
	}
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	s.Hub.Broadcast("rank", snap)
	writeJSON(w, http.StatusOK, snap)
}

// queueHandler sets the queue: ?set=comp|qp (or JSON {"queue": …}).
func (s *Server) queueHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet && r.Method != http.MethodPost && r.Method != http.MethodPut {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	queue := r.URL.Query().Get("set")
	if queue == "" && (r.Method == http.MethodPost || r.Method == http.MethodPut) {
		var req struct {
			Queue string `json:"queue"`
		}
		body, _ := io.ReadAll(io.LimitReader(r.Body, 1<<16))
		_ = json.Unmarshal(body, &req)
		queue = req.Queue
	}
	if queue == "" {
		writeJSON(w, http.StatusOK, map[string]string{"queue": s.Store.State().Queue})
		return
	}
	snap, err := s.Store.SetQueue(queue)
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	s.Hub.Broadcast("queue", snap)
	writeJSON(w, http.StatusOK, snap)
}

func (s *Server) gameHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet && r.Method != http.MethodPost && r.Method != http.MethodPut {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	game := r.URL.Query().Get("set")
	if game == "" && (r.Method == http.MethodPost || r.Method == http.MethodPut) {
		var req struct {
			Game string `json:"game"`
		}
		body, _ := io.ReadAll(io.LimitReader(r.Body, 1<<16))
		_ = json.Unmarshal(body, &req)
		game = req.Game
	}
	if game == "" {
		http.Error(w, "game required", http.StatusBadRequest)
		return
	}
	snap, err := s.Store.SetGame(game)
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	s.Hub.Broadcast("game", snap)
	writeJSON(w, http.StatusOK, snap)
}

func (s *Server) modeHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet && r.Method != http.MethodPost && r.Method != http.MethodPut {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	mode := r.URL.Query().Get("set")
	if mode == "" && (r.Method == http.MethodPost || r.Method == http.MethodPut) {
		var req struct {
			Mode string `json:"mode"`
		}
		body, _ := io.ReadAll(io.LimitReader(r.Body, 1<<16))
		_ = json.Unmarshal(body, &req)
		mode = req.Mode
	}
	if mode == "" {
		http.Error(w, "mode required", http.StatusBadRequest)
		return
	}
	snap, err := s.Store.SetMode(mode)
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	s.Hub.Broadcast("mode", snap)
	writeJSON(w, http.StatusOK, snap)
}

func (s *Server) roleHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet && r.Method != http.MethodPost && r.Method != http.MethodPut {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	role := r.URL.Query().Get("set")
	if role == "" && (r.Method == http.MethodPost || r.Method == http.MethodPut) {
		var req struct {
			Role string `json:"role"`
		}
		body, _ := io.ReadAll(io.LimitReader(r.Body, 1<<16))
		_ = json.Unmarshal(body, &req)
		role = req.Role
	}
	if role == "" {
		http.Error(w, "role required", http.StatusBadRequest)
		return
	}
	snap, err := s.Store.SetRole(role)
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	s.Hub.Broadcast("role", snap)
	writeJSON(w, http.StatusOK, snap)
}

func (s *Server) roleCycleHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet && r.Method != http.MethodPost && r.Method != http.MethodPut {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	roles := []string{}
	if set := r.URL.Query().Get("set"); set != "" {
		for _, part := range strings.Split(set, ",") {
			part = strings.TrimSpace(strings.ToLower(part))
			if part != "" {
				roles = append(roles, part)
			}
		}
	}
	if len(roles) == 0 && (r.Method == http.MethodPost || r.Method == http.MethodPut) {
		var req struct {
			RoleCycle []string `json:"roleCycle"`
			Roles     []string `json:"roles"`
		}
		body, _ := io.ReadAll(io.LimitReader(r.Body, 1<<16))
		_ = json.Unmarshal(body, &req)
		if len(req.RoleCycle) > 0 {
			roles = req.RoleCycle
		} else {
			roles = req.Roles
		}
	}
	if len(roles) == 0 {
		http.Error(w, "roleCycle required", http.StatusBadRequest)
		return
	}
	snap, err := s.Store.SetRoleCycle(roles)
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	s.Hub.Broadcast("role_cycle", snap)
	writeJSON(w, http.StatusOK, snap)
}

func (s *Server) getState(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	writeJSON(w, http.StatusOK, s.Store.State())
}

func (s *Server) stateHandler(w http.ResponseWriter, r *http.Request) {
	switch r.Method {
	case http.MethodGet:
		s.getState(w, r)
	case http.MethodPut, http.MethodPost:
		body, err := io.ReadAll(io.LimitReader(r.Body, 1<<16))
		if err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
		var st store.State
		if err := json.Unmarshal(body, &st); err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
		snap, err := s.Store.SetState(st)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		s.Hub.Broadcast("state", snap)
		writeJSON(w, http.StatusOK, snap)
	default:
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
	}
}

func (s *Server) setRank(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost && r.Method != http.MethodPut && r.Method != http.MethodGet {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	rank := -1
	if q := r.URL.Query().Get("rank"); q != "" {
		var n int
		if _, err := fmt.Sscanf(q, "%d", &n); err == nil {
			rank = n
		}
	}
	if r.Method == http.MethodPost || r.Method == http.MethodPut {
		body, _ := io.ReadAll(io.LimitReader(r.Body, 1<<16))
		if len(body) > 0 {
			var req struct {
				Rank int `json:"rank"`
			}
			if json.Unmarshal(body, &req) == nil {
				rank = req.Rank
			}
		}
	}
	if rank < 0 {
		http.Error(w, "rank required", http.StatusBadRequest)
		return
	}
	snap, err := s.Store.SetRank(rank)
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	s.Hub.Broadcast("rank", snap)
	writeJSON(w, http.StatusOK, snap)
}

func (s *Server) getSnapshot(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	writeJSON(w, http.StatusOK, s.Store.Snapshot())
}

func (s *Server) getDeckState(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	base := strings.TrimRight(s.Runtime.BaseURL, "/")
	writeJSON(w, http.StatusOK, deck.FromSnapshot(s.Store.Snapshot(), base))
}

func (s *Server) getRuntime(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	writeJSON(w, http.StatusOK, s.Runtime)
}

func (s *Server) getVersion(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"version": version.Display()})
}

func (s *Server) updateCheck(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet && r.Method != http.MethodPost {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	if s.Updater == nil {
		writeJSON(w, http.StatusOK, update.Info{
			Current:    version.Display(),
			Skipped:    true,
			SkipReason: "updater unavailable",
		})
		return
	}
	force := r.URL.Query().Get("force") == "1" || r.URL.Query().Get("force") == "true"
	info := s.Updater.Check(force)
	writeJSON(w, http.StatusOK, info)
}

func (s *Server) updateApply(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost && r.Method != http.MethodGet {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	if s.Updater == nil {
		http.Error(w, "updater unavailable", http.StatusInternalServerError)
		return
	}
	s.UpdateJob.Start(func() update.Info { return s.Updater.Check(true) }, s.Store.Dir(), func() {
		if s.OnQuit != nil {
			s.OnQuit()
			return
		}
		os.Exit(0)
	})
	writeJSON(w, http.StatusAccepted, map[string]bool{"ok": true})
}

func (s *Server) updateStatus(w http.ResponseWriter, r *http.Request) {
	switch r.Method {
	case http.MethodGet:
	case http.MethodDelete:
		s.UpdateJob.Dismiss()
	default:
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	writeJSON(w, http.StatusOK, s.UpdateJob.Status())
}

func (s *Server) settings(w http.ResponseWriter, r *http.Request) {
	switch r.Method {
	case http.MethodGet:
		writeJSON(w, http.StatusOK, s.Store.Settings())
	case http.MethodPut, http.MethodPost:
		body, err := io.ReadAll(io.LimitReader(r.Body, 1<<20))
		if err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
		var next store.Settings
		if err := json.Unmarshal(body, &next); err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
		if next.Scale == 0 {
			next.Scale = s.Store.Settings().Scale
		}
		// 0 is a real neon glow value, so only a missing field keeps the current one.
		var present map[string]json.RawMessage
		_ = json.Unmarshal(body, &present)
		if _, ok := present["neonGlow"]; !ok {
			next.NeonGlow = s.Store.Settings().NeonGlow
		}
		if _, ok := present["neonTextGlow"]; !ok {
			next.NeonTextGlow = s.Store.Settings().NeonTextGlow
		}
		snap, err := s.Store.UpdateSettings(next)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		s.syncOBSFromSettings()
		s.Hub.Broadcast("settings", snap)
		writeJSON(w, http.StatusOK, snap)
	default:
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
	}
}

func (s *Server) uploadBg(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	if err := r.ParseMultipartForm(12 << 20); err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	file, header, err := r.FormFile("file")
	if err != nil {
		http.Error(w, "file required", http.StatusBadRequest)
		return
	}
	defer file.Close()

	ext := strings.ToLower(filepath.Ext(header.Filename))
	switch ext {
	case ".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp":
	default:
		http.Error(w, "unsupported image type", http.StatusBadRequest)
		return
	}

	uploadsDir := filepath.Join(s.Store.Dir(), "uploads")
	if err := os.MkdirAll(uploadsDir, 0o755); err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	name := fmt.Sprintf("bg_%d%s", time.Now().UnixNano(), ext)
	dstPath := filepath.Join(uploadsDir, name)
	dst, err := os.Create(dstPath)
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	defer dst.Close()
	if _, err := io.Copy(dst, file); err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}

	url := "/uploads/" + name
	cfg := s.Store.Settings()
	cfg.BgImage = url
	cfg.BgType = "image"
	snap, err := s.Store.UpdateSettings(cfg)
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	s.Hub.Broadcast("settings", snap)
	writeJSON(w, http.StatusOK, map[string]any{
		"ok":       true,
		"url":      url,
		"settings": snap.Settings,
		"state":    snap.State,
	})
}

func (s *Server) obsStatus(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	writeJSON(w, http.StatusOK, s.OBS.Status())
}

func (s *Server) obsConnect(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost && r.Method != http.MethodGet {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	s.syncOBSFromSettings()
	if err := s.OBS.Connect(); err != nil {
		writeJSON(w, http.StatusBadGateway, map[string]any{
			"ok":     false,
			"error":  err.Error(),
			"status": s.OBS.Status(),
			"hint":   "Включи Tools → WebSocket Server в OBS (порт 4455) и укажи пароль в админке.",
		})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "status": s.OBS.Status()})
}

func (s *Server) obsDisconnect(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost && r.Method != http.MethodGet {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	s.OBS.Disconnect()
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "status": s.OBS.Status()})
}

func (s *Server) obsScenes(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	s.syncOBSFromSettings()
	names, current, err := s.OBS.Scenes()
	if err != nil {
		writeJSON(w, http.StatusBadGateway, map[string]any{
			"ok":    false,
			"error": err.Error(),
		})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"ok":             true,
		"scenes":         names,
		"currentProgram": current,
		"selected":       s.Store.Settings().ObsScene,
	})
}

func (s *Server) obsEnsure(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost && r.Method != http.MethodGet {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	s.syncOBSFromSettings()
	scene := s.Store.Settings().ObsScene
	if r.URL.Query().Get("scene") != "" {
		scene = r.URL.Query().Get("scene")
	}
	if r.Method == http.MethodPost {
		body, _ := io.ReadAll(io.LimitReader(r.Body, 1<<16))
		if len(body) > 0 {
			var req struct {
				Scene string `json:"scene"`
			}
			if json.Unmarshal(body, &req) == nil && req.Scene != "" {
				scene = req.Scene
			}
		}
	}
	res, err := s.OBS.EnsureOnScene(scene, s.Runtime.OverlayURL)
	if err != nil {
		writeJSON(w, http.StatusBadGateway, map[string]any{"ok": false, "error": err.Error()})
		return
	}
	// Persist selected scene if ensure succeeded.
	cfg := s.Store.Settings()
	if cfg.ObsScene != scene {
		cfg.ObsScene = scene
		_, _ = s.Store.UpdateSettings(cfg)
		s.syncOBSFromSettings()
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "result": res})
}

var upgrader = websocket.Upgrader{
	CheckOrigin: func(r *http.Request) bool { return true },
}

func (s *Server) ws(w http.ResponseWriter, r *http.Request) {
	conn, err := upgrader.Upgrade(w, r, nil)
	if err != nil {
		return
	}
	defer conn.Close()

	snap := s.Store.Snapshot()
	_ = conn.WriteJSON(hub.Message{
		Type:     "hello",
		State:    snap.State,
		Settings: snap.Settings,
		View:     snap.View,
		Deck:     deck.FromSnapshot(snap, ""),
	})

	ch := s.Hub.Subscribe()
	defer s.Hub.Unsubscribe(ch)

	done := make(chan struct{})
	go func() {
		defer close(done)
		for {
			if _, _, err := conn.ReadMessage(); err != nil {
				return
			}
		}
	}()

	for {
		select {
		case <-done:
			return
		case msg, ok := <-ch:
			if !ok {
				return
			}
			if err := conn.WriteMessage(websocket.TextMessage, msg); err != nil {
				return
			}
		}
	}
}

func writeJSON(w http.ResponseWriter, code int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(code)
	_ = json.NewEncoder(w).Encode(v)
}

func (s *Server) showOverlay(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost && r.Method != http.MethodGet {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	snap := s.Store.Snapshot()
	if snap.State.Mode == store.ModeRolesRotate {
		next, err := s.Store.CycleRole()
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		snap = next
	}
	s.Hub.BroadcastShow(snap)
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "snapshot": snap})
}

func appearanceOnly(in store.Settings) store.Settings {
	out := in
	out.ObsHost = ""
	out.ObsPort = 0
	out.ObsPassword = ""
	out.ObsScene = ""
	out.ObsSourceName = ""
	return out
}

func (s *Server) customSkins(w http.ResponseWriter, r *http.Request) {
	if s.Skins == nil {
		http.Error(w, "skins unavailable", http.StatusInternalServerError)
		return
	}
	switch r.Method {
	case http.MethodGet:
		writeJSON(w, http.StatusOK, map[string]any{"skins": s.Skins.List()})
	case http.MethodPost, http.MethodPut:
		body, err := io.ReadAll(io.LimitReader(r.Body, 1<<20))
		if err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
		var req struct {
			Name     string          `json:"name"`
			Settings *store.Settings `json:"settings"`
		}
		if err := json.Unmarshal(body, &req); err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
		name := strings.TrimSpace(req.Name)
		if name == "" {
			http.Error(w, "name required", http.StatusBadRequest)
			return
		}
		settings := s.Store.Settings()
		if req.Settings != nil {
			settings = *req.Settings
		}
		skin, err := s.Skins.Save(name, appearanceOnly(settings))
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		writeJSON(w, http.StatusOK, skin)
	case http.MethodDelete:
		id := strings.TrimSpace(r.URL.Query().Get("id"))
		if id == "" {
			var req struct {
				ID string `json:"id"`
			}
			body, _ := io.ReadAll(io.LimitReader(r.Body, 1<<16))
			_ = json.Unmarshal(body, &req)
			id = strings.TrimSpace(req.ID)
		}
		if id == "" {
			http.Error(w, "id required", http.StatusBadRequest)
			return
		}
		if !s.Skins.Delete(id) {
			http.Error(w, "not found", http.StatusNotFound)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "id": id})
	case http.MethodPatch:
		// Rename: PATCH /api/skins?id=... {"name": "..."}
		id := strings.TrimSpace(r.URL.Query().Get("id"))
		var req struct {
			Name string `json:"name"`
		}
		body, _ := io.ReadAll(io.LimitReader(r.Body, 1<<16))
		_ = json.Unmarshal(body, &req)
		name := strings.TrimSpace(req.Name)
		if id == "" || name == "" {
			http.Error(w, "id and name required", http.StatusBadRequest)
			return
		}
		ok, err := s.Skins.Rename(id, name)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		if !ok {
			http.Error(w, "not found", http.StatusNotFound)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "id": id, "name": name})
	default:
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
	}
}

func (s *Server) cors(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Access-Control-Allow-Origin", "*")
		w.Header().Set("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS")
		w.Header().Set("Access-Control-Allow-Headers", "Content-Type")
		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		if strings.HasPrefix(r.URL.Path, "/overlay/") || strings.HasPrefix(r.URL.Path, "/admin/") {
			w.Header().Set("Cache-Control", "no-store, no-cache, must-revalidate")
			w.Header().Set("Pragma", "no-cache")
		}
		next.ServeHTTP(w, r)
	})
}
