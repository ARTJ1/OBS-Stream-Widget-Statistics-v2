package store

import (
	"strings"
	"testing"
)

func TestSceneLayoutSettings(t *testing.T) {
	s := newTestStore(t, ModeClassic)
	next := s.Settings()
	next.Layout = "slot"
	next.SceneThemes = map[string]string{"slot": "noir", "comic": "nope", "neon": "x", "arcade": "gameboy"}
	snap, err := s.UpdateSettings(next)
	if err != nil {
		t.Fatal(err)
	}
	got := snap.Settings
	if got.Layout != "slot" {
		t.Fatalf("layout = %q, want slot", got.Layout)
	}
	want := map[string]string{"slot": "noir", "arcade": "gameboy"}
	if len(got.SceneThemes) != len(want) {
		t.Fatalf("sceneThemes = %v, want %v", got.SceneThemes, want)
	}
	for k, v := range want {
		if got.SceneThemes[k] != v {
			t.Fatalf("sceneThemes = %v, want %v", got.SceneThemes, want)
		}
	}
}

func TestWithSceneFx(t *testing.T) {
	cases := map[string]string{
		"":                            sceneLayoutFx + "," + winterLayoutFx,
		"none":                        sceneLayoutFx + "," + winterLayoutFx,
		"neon-win":                    "neon-win," + sceneLayoutFx + "," + winterLayoutFx,
		"fw-win,scene-set":            "fw-win,scene-set," + winterLayoutFx,
		"fw-win,scene-set,winter-set": "fw-win,scene-set,winter-set",
	}
	for in, want := range cases {
		if got := withSceneFx(in); got != want {
			t.Errorf("withSceneFx(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestWinterSceneLayouts(t *testing.T) {
	for _, layout := range []string{"newyear", "globe", "aurora"} {
		s := newTestStore(t, ModeClassic)
		next := s.Settings()
		next.Layout = layout
		next.SceneThemes = map[string]string{"newyear": "frost", "globe": "ebony", "aurora": "violet", "globe2": "x"}
		snap, err := s.UpdateSettings(next)
		if err != nil {
			t.Fatal(err)
		}
		if snap.Settings.Layout != layout {
			t.Fatalf("layout = %q, want %q", snap.Settings.Layout, layout)
		}
		want := map[string]string{"newyear": "frost", "globe": "ebony", "aurora": "violet"}
		if len(snap.Settings.SceneThemes) != len(want) {
			t.Fatalf("sceneThemes = %v, want %v", snap.Settings.SceneThemes, want)
		}
	}
	for _, id := range []string{"ny-win", "gl-loss", "au-lake"} {
		if !strings.Contains(winterLayoutFx, id+",") {
			t.Errorf("winterLayoutFx misses %s", id)
		}
	}
}
