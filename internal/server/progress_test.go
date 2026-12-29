package server

import (
	"bytes"
	"encoding/json"
	"fmt"
	"image"
	"image/png"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/ARTJ1/OBS-Stream-Widget-Statistics-v2/internal/obsbridge"
	"github.com/ARTJ1/OBS-Stream-Widget-Statistics-v2/internal/store"
)

func progressServer(t *testing.T) *Server {
	t.Helper()
	st, err := store.New(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	obs := obsbridge.New()
	cfg := st.Settings()
	cfg.ObsHost, cfg.ObsPort = "127.0.0.1", 1 // nobody listens there
	if _, err := st.UpdateSettings(cfg); err != nil {
		t.Fatal(err)
	}
	s := &Server{Store: st, OBS: obs, mux: http.NewServeMux()}
	return s
}

func call(h http.HandlerFunc, method, url, origin string, body []byte) *httptest.ResponseRecorder {
	r := httptest.NewRequest(method, url, bytes.NewReader(body))
	r.Host = "127.0.0.1:19123"
	if origin != "" {
		r.Header.Set("Origin", origin)
	}
	w := httptest.NewRecorder()
	h(w, r)
	return w
}

func TestHistoryAPI(t *testing.T) {
	s := progressServer(t)
	s.Store.AddWin()
	s.Store.AddLoss()
	var got struct {
		Game    string
		Matches []store.Match
	}
	list := func() {
		got.Matches = nil
		if err := json.Unmarshal(call(s.history, "GET", "/api/history", "", nil).Body.Bytes(), &got); err != nil {
			t.Fatal(err)
		}
	}
	list()
	if got.Game != store.GameOverwatch || len(got.Matches) != 2 {
		t.Fatalf("got %+v", got)
	}
	url := fmt.Sprintf("/api/history?id=%d", got.Matches[0].Time)
	if c := call(s.history, "DELETE", url, "https://example.com", nil).Code; c != http.StatusForbidden {
		t.Fatalf("a website could delete a match: %d", c)
	}
	if c := call(s.history, "DELETE", url, "http://127.0.0.1:19123", nil).Code; c != http.StatusOK {
		t.Fatalf("delete: %d", c)
	}
	list()
	if len(got.Matches) != 1 || got.Matches[0].Win {
		t.Fatalf("after delete: %+v", got.Matches)
	}
	if v := s.Store.Snapshot().View; v.Wins != 1 || v.Losses != 1 {
		t.Fatalf("delete touched the score: %+v", v)
	}
}

func TestResultsShowChecks(t *testing.T) {
	s := progressServer(t)
	var pic bytes.Buffer
	png.Encode(&pic, image.NewRGBA(image.Rect(0, 0, 4, 4)))
	if c := call(s.resultsShow, "POST", "/api/results/show", "", []byte("not a picture")).Code; c != http.StatusBadRequest {
		t.Fatalf("junk body: %d", c)
	}
	if c := call(s.resultsShow, "POST", "/api/results/show", "https://example.com", pic.Bytes()).Code; c != http.StatusForbidden {
		t.Fatalf("a website could show a picture: %d", c)
	}
	// OBS is not running: an error, and the picture is not kept.
	if c := call(s.resultsShow, "POST", "/api/results/show", "", pic.Bytes()).Code; c != http.StatusBadGateway {
		t.Fatalf("no OBS: %d", c)
	}
	if c := call(s.resultsPage, "GET", "/results/picture.png", "", nil).Code; c != http.StatusNotFound {
		t.Fatalf("picture kept: %d", c)
	}
}
