package obsbridge

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"slices"
	"strconv"
	"sync"
	"testing"

	"github.com/gorilla/websocket"
)

// fakeOBS speaks just enough obs-websocket to list, add and remove inputs.
type fakeOBS struct {
	mu     sync.Mutex
	inputs map[string]map[string]any // name -> create request
}

func (f *fakeOBS) names() []string {
	f.mu.Lock()
	defer f.mu.Unlock()
	out := []string{}
	for n := range f.inputs {
		out = append(out, n)
	}
	slices.Sort(out)
	return out
}

func (f *fakeOBS) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	up := websocket.Upgrader{Subprotocols: []string{"obswebsocket.json"}}
	c, err := up.Upgrade(w, r, nil)
	if err != nil {
		return
	}
	defer c.Close()
	send := func(op int, d any) { _ = c.WriteJSON(map[string]any{"op": op, "d": d}) }
	send(0, map[string]any{"obsWebSocketVersion": "5.1.0", "rpcVersion": 1})
	for {
		var m struct {
			Op int
			D  struct {
				RequestType, RequestID string
				RequestData            map[string]any
			}
		}
		if err := c.ReadJSON(&m); err != nil {
			return
		}
		if m.Op == 1 {
			send(2, map[string]any{"negotiatedRpcVersion": 1})
			continue
		}
		data := map[string]any{}
		name, _ := m.D.RequestData["inputName"].(string)
		f.mu.Lock()
		switch m.D.RequestType {
		case "GetSceneList":
			data["currentProgramSceneName"] = "Live"
		case "GetVideoSettings":
			data["baseWidth"], data["baseHeight"] = 2560, 1440
		case "GetInputList":
			list := []any{}
			for n := range f.inputs {
				list = append(list, map[string]any{"inputName": n})
			}
			data["inputs"] = list
		case "CreateInput":
			f.inputs[name] = m.D.RequestData
		case "RemoveInput":
			delete(f.inputs, name)
		}
		f.mu.Unlock()
		send(7, map[string]any{"requestType": m.D.RequestType, "requestId": m.D.RequestID,
			"requestStatus": map[string]any{"result": true, "code": 100}, "responseData": data})
	}
}

func TestPopup(t *testing.T) {
	obs := &fakeOBS{inputs: map[string]map[string]any{"Widget": {}, "Game": {}}}
	srv := httptest.NewServer(obs)
	defer srv.Close()
	u, _ := url.Parse(srv.URL)
	port, _ := strconv.Atoi(u.Port())
	b := New()
	b.Configure(Config{Host: "127.0.0.1", Port: port})

	for range 2 { // showing again replaces the first one
		if err := b.ShowPopup("http://127.0.0.1:19123/results/"); err != nil {
			t.Fatal(err)
		}
	}
	if got := obs.names(); !slices.Equal(got, []string{"Game", "Widget", popupName}) {
		t.Fatalf("inputs = %v", got)
	}
	req := obs.inputs[popupName]
	js, _ := json.Marshal(req["inputSettings"])
	if req["sceneName"] != "Live" || req["inputKind"] != "browser_source" ||
		string(js) != `{"css":"","fps":30,"height":1440,"url":"http://127.0.0.1:19123/results/","width":2560}` {
		t.Fatalf("created %v", req)
	}
	b.HidePopup()
	b.HidePopup()
	if got := obs.names(); !slices.Equal(got, []string{"Game", "Widget"}) {
		t.Fatalf("inputs after hide = %v", got)
	}
}
