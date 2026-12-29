package server

import (
	"bytes"
	"fmt"
	"image/png"
	"io"
	"net"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"time"
)

// Progress page: match history and the results picture shown on stream.

const (
	resultsShowFor  = 15 * time.Second
	resultsLoadTime = 2 * time.Second // the page needs a moment to start in OBS
	resultsMaxBytes = 12 << 20
)

// resultsPopup holds the picture on stream now. In memory only: nothing stays on disk.
type resultsPopup struct {
	mu    sync.Mutex
	png   []byte
	timer *time.Timer
}

// ownPage lets through this app's pages and tools without an Origin, but not some
// website open in the same browser.
func ownPage(r *http.Request) bool {
	origin := r.Header.Get("Origin")
	if origin == "" {
		return true
	}
	u, err := url.Parse(origin)
	if err != nil {
		return false
	}
	ip := net.ParseIP(u.Hostname())
	return u.Host == r.Host && (u.Hostname() == "localhost" || ip != nil && ip.IsLoopback())
}

// history: GET lists the matches of the current game, DELETE ?id= removes one.
func (s *Server) history(w http.ResponseWriter, r *http.Request) {
	switch r.Method {
	case http.MethodGet:
		game := s.Store.State().Game
		w.Header().Set("Cache-Control", "no-store")
		writeJSON(w, http.StatusOK, map[string]any{"game": game, "matches": s.Store.History(game)})
	case http.MethodDelete:
		if !ownPage(r) {
			http.Error(w, "forbidden", http.StatusForbidden)
			return
		}
		id, err := strconv.ParseInt(r.URL.Query().Get("id"), 10, 64)
		if err != nil || !s.Store.DeleteMatch(id) {
			http.Error(w, "no such match", http.StatusNotFound)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true})
	default:
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
	}
}

// resultsShow takes the picture (PNG body) and shows it in OBS for resultsShowFor.
func (s *Server) resultsShow(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	if !ownPage(r) {
		http.Error(w, "forbidden", http.StatusForbidden)
		return
	}
	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, resultsMaxBytes))
	if err == nil {
		_, err = png.DecodeConfig(bytes.NewReader(body))
	}
	if err != nil {
		http.Error(w, "png picture required", http.StatusBadRequest)
		return
	}
	p := &s.results
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.timer != nil {
		p.timer.Stop()
	}
	p.png = body
	s.syncOBSFromSettings()
	page := fmt.Sprintf("%s/results/?t=%d", strings.TrimRight(s.Runtime.BaseURL, "/"), time.Now().UnixMilli())
	if err := s.OBS.ShowPopup(page); err != nil {
		p.png = nil
		writeJSON(w, http.StatusBadGateway, map[string]any{"ok": false, "error": err.Error()})
		return
	}
	var timer *time.Timer
	timer = time.AfterFunc(resultsLoadTime+resultsShowFor, func() {
		p.mu.Lock()
		defer p.mu.Unlock()
		if p.timer == timer { // else a newer picture is up
			p.png, p.timer = nil, nil
			s.OBS.HidePopup()
		}
	})
	p.timer = timer
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "seconds": int(resultsShowFor.Seconds())})
}

// resultsPage is what the temporary OBS source opens: the picture alone, fading in and out.
func (s *Server) resultsPage(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	switch r.URL.Path {
	case "/results/":
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		fmt.Fprintf(w, resultsHTML, resultsShowFor.Milliseconds())
	case "/results/picture.png":
		s.results.mu.Lock()
		b := s.results.png
		s.results.mu.Unlock()
		if b == nil {
			http.NotFound(w, r)
			return
		}
		w.Header().Set("Content-Type", "image/png")
		_, _ = w.Write(b)
	default:
		http.NotFound(w, r)
	}
}

const resultsHTML = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Results</title><style>
html,body{margin:0;height:100%%;background:transparent;overflow:hidden}
body{display:grid;place-items:center}
img{max-width:82vw;max-height:88vh;border-radius:1.6vh;box-shadow:0 2vh 7vh rgba(0,0,0,.55);animation:show %dms both}
@keyframes show{0%%{opacity:0;transform:translateY(5vh) scale(.95)}4%%{opacity:1;transform:none}96%%{opacity:1;transform:none}100%%{opacity:0;transform:scale(.98)}}
</style></head><body><img src="picture.png" alt=""></body></html>`
