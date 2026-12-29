package store

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

const MaxRankOverwatch = 45 + 500 // Bronze..Champion incl. Emerald (45) + Top 500 = 545
const MaxRankApex = 7*4 + 750     // Rookie..Master (28) + Predator 750 = 778

// autoRankTop500 is what auto rank sends for a "TOP 500" label (the "#500" step).
const autoRankTop500 = 45

// owEmeraldInsertAt is the first index of the old Diamond tier (and everything above),
// which shifts +5 when Emerald is inserted between Platinum and Diamond.
const owEmeraldInsertAt = 20
const owEmeraldShift = 5
const owLadderEmerald = 1

// Deprecated alias — prefer maxRankFor(game).
const MaxRankIndex = MaxRankOverwatch

const (
	GameOverwatch = "overwatch"
	GameApex      = "apex"

	ModeClassic     = "classic"
	ModeRolesShared = "roles_shared" // shared W/L, per-role rank
	ModeRolesSplit  = "roles_split"  // per-role W/L and rank
	ModeRolesRotate = "roles_rotate" // shared W/L, per-role rank, rotate on appear

	RoleTank    = "tank"
	RoleSupport = "support"
	RoleDamage  = "damage"

	// Queues: what the counters count. Competitive is the default; Quick Play has its
	// own wins and losses per game and no rank on the widget.
	QueueComp  = "comp"
	QueueQuick = "qp"
)

var modeOrder = []string{ModeClassic, ModeRolesShared, ModeRolesSplit, ModeRolesRotate}
var roleOrder = []string{RoleTank, RoleSupport, RoleDamage}
var gameOrder = []string{GameOverwatch, GameApex}

type RoleStats struct {
	Wins   int `json:"wins"`
	Losses int `json:"losses"`
	Rank   int `json:"rank"`
}

// QPStats are the Quick Play wins and losses of one game.
type QPStats struct {
	Wins   int `json:"wins"`
	Losses int `json:"losses"`
}

// GameBlob is a snapshot of play stats for one game title.
type GameBlob struct {
	Mode      string               `json:"mode"`
	Role      string               `json:"role"`
	RoleCycle []string             `json:"roleCycle"`
	Wins      int                  `json:"wins"`
	Losses    int                  `json:"losses"`
	Rank      int                  `json:"rank"`
	Roles     map[string]RoleStats `json:"roles"`
	QP        QPStats              `json:"qp"`
}

type State struct {
	Game      string               `json:"game"`
	Mode      string               `json:"mode"`
	Role      string               `json:"role"`
	RoleCycle []string             `json:"roleCycle"`
	Wins      int                  `json:"wins"`
	Losses    int                  `json:"losses"`
	Rank      int                  `json:"rank"`
	Roles     map[string]RoleStats `json:"roles"`
	Saved     map[string]GameBlob  `json:"saved,omitempty"`
	// Queue is QueueComp or QueueQuick; it stays when the game changes.
	Queue    string  `json:"queue"`
	QP       QPStats `json:"qp"`                 // Quick Play W/L of the current game
	OwLadder int     `json:"owLadder,omitempty"` // 1 = Emerald between Platinum/Diamond
}

// View is the currently displayed W/L/rank for overlay clients.
type View struct {
	Wins   int    `json:"wins"`
	Losses int    `json:"losses"`
	Rank   int    `json:"rank"`
	Mode   string `json:"mode"`
	Role   string `json:"role"`
	Game   string `json:"game"`
	// Queue is QueueComp or QueueQuick: Quick Play shows its own W/L and no rank.
	Queue string `json:"queue"`
	// StartRank is the rank at session start (app launch or last W/L reset),
	// used by the "session" layout to show progress this stream.
	StartRank int `json:"startRank"`
	// Recent holds this session's latest results, oldest first ("w" / "l"),
	// for the "form" layout.
	Recent []string `json:"recent"`
}

type Settings struct {
	BgType   string `json:"bgType"`
	BgColor  string `json:"bgColor"`
	BgImage  string `json:"bgImage"`
	Font     string `json:"font"`
	FontSize int    `json:"fontSize"`
	// Scale renders the widget bigger or smaller (percent, 100 = natural). Stretching
	// the source in OBS is folded into this so the widget stays sharp.
	Scale           int    `json:"scale"`
	WinsColor       string `json:"winsColor"`
	LossesColor     string `json:"lossesColor"`
	RankTextColor   string `json:"rankTextColor"`
	AnimDirection   string `json:"animDirection"`
	AnimDurationIn  int    `json:"animDurationIn"`
	AnimStayTime    int    `json:"animStayTime"`
	AnimDurationOut int    `json:"animDurationOut"`
	HiddenTime      int    `json:"hiddenTime"`
	AlwaysVisible   bool   `json:"alwaysVisible"` // skip the show/hide cycle

	Layout string `json:"layout"` // detailed | mini | card | badge | strip | minimal | column | ring | slant | scoreboard | session | form | ladder | roles | hex | feed | tug | flip | tcard | neon
	// | fireworks | slot | holo | comic | arcade | newyear | globe | aurora (scenes: a picture around the stats)
	// CardFx: trading-card reactions, comma list of stars|flip|heat|shine|float|streak, or "none"
	// (streak: the stars count the win streak instead of the rank).
	CardFx string `json:"cardFx"`
	// LayoutFx: reactions of every other layout (the widget moving on a win / loss, and
	// layout details), comma list of ids like detailed-win or form-belt, or "none".
	LayoutFx       string `json:"layoutFx"`
	IconColor      string `json:"iconColor"`
	VesselStyle    string `json:"vesselStyle"` // classic|royal|rage|inferno|toxic|nova|fang|hard|grim|solid|sharp|award|medal|miraqlesan
	SeparatorColor string `json:"separatorColor"`
	// Neon layout (by RosesBlue): numbers and lines, the W: / L: letters, the wave on the lines.
	NeonColor     string `json:"neonColor"`
	NeonTextColor string `json:"neonTextColor"`
	NeonWaveColor string `json:"neonWaveColor"`
	// Neon glow strength in percent (0 = none, 100 = default, up to 200): numbers and
	// lines, and the W: / L: letters on their own.
	NeonGlow     int `json:"neonGlow"`
	NeonTextGlow int `json:"neonTextGlow"`
	// SceneThemes: the look of each scene layout, layout -> theme (see sceneThemes).
	SceneThemes  map[string]string `json:"sceneThemes"`
	AppearEffect string            `json:"appearEffect"` // slide | fade | bounce | zoom
	FillStyle    string            `json:"fillStyle"`    // liquid | solid | glow | bubble
	RankFx       string            `json:"rankFx"`

	FillLimit       int    `json:"fillLimit"`
	FillDurationMs  int    `json:"fillDurationMs"`
	EmptyDurationMs int    `json:"emptyDurationMs"`
	EmptyEffect     string `json:"emptyEffect"`
	NumberAnimMs    int    `json:"numberAnimMs"`
	VesselWave      bool   `json:"vesselWave"`
	IdlePulse       bool   `json:"idlePulse"`
	SkinID          string `json:"skinId"`
	UiLang          string `json:"uiLang"`  // ru | en
	UiTheme         string `json:"uiTheme"` // dark | light

	ObsHost       string `json:"obsHost"`
	ObsPort       int    `json:"obsPort"`
	ObsPassword   string `json:"obsPassword"`
	ObsScene      string `json:"obsScene"`
	ObsSourceName string `json:"obsSourceName"`
}

type Snapshot struct {
	State    State    `json:"state"`
	Settings Settings `json:"settings"`
	View     View     `json:"view"`
}

type Store struct {
	mu       sync.RWMutex
	dir      string
	state    State
	settings Settings
	// sessionStart: rank at session start per "game/role" ("game/" for classic). In memory only.
	sessionStart map[string]int
	// recent: latest results this session, oldest first. In memory only.
	recent []string
	// recentQP: the same for Quick Play, so switching queues keeps both forms.
	recentQP []string
	// history: every counted match (history.go).
	history []Match
	now     func() time.Time // time.Now; tests move it
}

const maxRecent = 10

// DefaultCardFx are the trading-card reactions on out of the box.
const DefaultCardFx = "stars,flip,heat"

// DefaultLayoutFx are the layout reactions on out of the box: every win / loss motion and
// the details that only play after a game. Motion at rest and the rest are opt-in.
// Keep in step with LAYOUT_FX_DEFAULT in web/overlay/widget.js.
const DefaultLayoutFx = "detailed-win,detailed-loss,mini-win,mini-loss,card-win,card-loss," +
	"strip-win,strip-loss,minimal-win,minimal-loss,column-win,column-loss,ring-win,ring-loss,slant-win,slant-loss," +
	"scoreboard-win,scoreboard-loss,session-win,session-loss,form-win,form-loss,ladder-win,ladder-loss," +
	"roles-win,roles-loss,hex-loss,feed-win,feed-loss,tug-win,tug-loss,flip-win,flip-loss," +
	"det-trace,mini-coin,mini-grow,card-wr,card-curtain,min-dmg,col-lift,ring-mark,sb-led,ses-label," +
	"form-belt,lad-near,lad-piano,rol-slide,rol-scan,hex-edges,hex-pulse,feed-flash,feed-cross,tug-jerk,tug-tension," +
	neonLayoutFx + "," + sceneLayoutFx + "," + winterLayoutFx

// sceneLayoutFx are the scene layouts' switches on out of the box (FX in web/overlay/scenes.js).
// "scene-set" is a marker: a saved list without it predates the scenes and gets these once.
const sceneLayoutFx = "fw-win,fw-loss,fw-idle,fw-light,fw-city," +
	"sl-win,sl-loss,sl-reel,sl-bulbs,sl-tag," +
	"ho-win,ho-loss,ho-float,ho-motes,ho-scan,ho-flicker," +
	"cm-win,cm-loss,cm-knock,cm-sticker,cm-tilt,cm-font," +
	"ar-win,ar-loss,ar-hud,ar-crt,ar-pad,ar-font,scene-set"

// winterLayoutFx are the switches of the New Year, snow globe and northern lights scenes,
// added after the first five; "winter-set" marks a list that has had them.
const winterLayoutFx = "ny-win,ny-loss,ny-lights,ny-snow,ny-bauble,ny-decor," +
	"gl-win,gl-loss,gl-snow,gl-smoke,gl-house," +
	"au-win,au-loss,au-stars,au-land,au-lake,winter-set"

// sceneThemes are the themes of each scene layout (THEMES in web/overlay/scenes.js);
// "skin" takes the colours of the current skin.
var sceneThemes = map[string][]string{
	"fireworks": {"night", "gold", "neon", "frost", "crimson", "skin"},
	"slot":      {"ruby", "emerald", "sapphire", "noir", "candy", "skin"},
	"holo":      {"cyan", "emerald", "amber", "violet", "red", "skin"},
	"comic":     {"classic", "pop", "noir", "sky", "lime", "skin"},
	"arcade":    {"retro", "gameboy", "synth", "amber", "cga", "skin"},
	"newyear":   {"classic", "gold", "frost", "candy", "multi", "skin"},
	"globe":     {"night", "dusk", "ebony", "day", "skin"},
	"aurora":    {"green", "violet", "ice", "rose", "skin"},
}

// cleanSceneThemes keeps known layouts with known themes only.
func cleanSceneThemes(in map[string]string) map[string]string {
	out := map[string]string{}
	for layout, theme := range in {
		for _, t := range sceneThemes[layout] {
			if t == theme {
				out[layout] = theme
				break
			}
		}
	}
	return out
}

// withSceneFx adds the scene layout defaults to a reaction list saved before they existed.
func withSceneFx(v string) string {
	v = withFxSet(v, "scene-set", sceneLayoutFx)
	return withFxSet(v, "winter-set", winterLayoutFx)
}

// withFxSet adds defaults to a list once, unless it already has their marker.
func withFxSet(v, marker, defaults string) string {
	for _, id := range strings.Split(v, ",") {
		if strings.TrimSpace(id) == marker {
			return v
		}
	}
	if v == "" || v == "none" {
		return defaults
	}
	return v + "," + defaults
}

// neonLayoutFx are the neon layout's switches on out of the box. "neon-set" is a marker:
// a saved list without it predates the neon layout and gets these added once.
const neonLayoutFx = "neon-win,neon-loss,neon-wave,neon-set"

// Neon layout colours out of the box.
const (
	DefaultNeonColor     = "#3ff0e6"
	DefaultNeonTextColor = "#f3ecff"
	DefaultNeonWaveColor = "#ff4fd8"
	DefaultNeonGlow      = 100
	MaxNeonGlow          = 200
)

// clampNeonGlow keeps a neon glow strength within 0..MaxNeonGlow percent.
func clampNeonGlow(v int) int {
	if v < 0 {
		return 0
	}
	if v > MaxNeonGlow {
		return MaxNeonGlow
	}
	return v
}

// withNeonFx adds the neon layout defaults to a reaction list saved before it existed.
func withNeonFx(v string) string {
	for _, id := range strings.Split(v, ",") {
		if strings.TrimSpace(id) == "neon-set" {
			return v
		}
	}
	if v == "" || v == "none" {
		return neonLayoutFx
	}
	return v + "," + neonLayoutFx
}

// quick reports whether the counters count Quick Play.
func (s *Store) quick() bool { return s.state.Queue == QueueQuick }

// recentPtr is the result list of the current queue.
func (s *Store) recentPtr() *[]string {
	if s.quick() {
		return &s.recentQP
	}
	return &s.recent
}

func (s *Store) pushRecent(r string) {
	rec := s.recentPtr()
	*rec = append(*rec, r)
	if len(*rec) > maxRecent {
		*rec = (*rec)[len(*rec)-maxRecent:]
	}
}

// dropRecent removes the latest r (an undo of a mistaken +1).
func (s *Store) dropRecent(r string) {
	rec := s.recentPtr()
	for i := len(*rec) - 1; i >= 0; i-- {
		if (*rec)[i] == r {
			*rec = append((*rec)[:i], (*rec)[i+1:]...)
			return
		}
	}
}

func DefaultSettings() Settings {
	return Settings{
		BgType:          "color",
		BgColor:         "rgba(0,0,0,0.7)",
		BgImage:         "",
		Font:            "Arial, sans-serif",
		FontSize:        16,
		Scale:           100,
		WinsColor:       "#00ff00",
		LossesColor:     "#ff0000",
		RankTextColor:   "#ffffff",
		IconColor:       "#ffffff",
		VesselStyle:     "classic",
		SeparatorColor:  "rgba(255,255,255,0.55)",
		NeonColor:       DefaultNeonColor,
		NeonTextColor:   DefaultNeonTextColor,
		NeonWaveColor:   DefaultNeonWaveColor,
		NeonGlow:        DefaultNeonGlow,
		NeonTextGlow:    DefaultNeonGlow,
		AppearEffect:    "slide",
		Layout:          "detailed",
		CardFx:          DefaultCardFx,
		LayoutFx:        DefaultLayoutFx,
		FillStyle:       "liquid",
		RankFx:          "classic",
		AnimDirection:   "left",
		AnimDurationIn:  500,
		AnimStayTime:    10000,
		AnimDurationOut: 500,
		HiddenTime:      8000,
		FillLimit:       10,
		FillDurationMs:  650,
		EmptyDurationMs: 1600,
		EmptyEffect:     "drain",
		NumberAnimMs:    500,
		VesselWave:      true,
		IdlePulse:       true,
		SkinID:          "default",
		UiLang:          "ru",
		UiTheme:         "dark",
		ObsHost:         "127.0.0.1",
		ObsPort:         4455,
		ObsPassword:     "",
		ObsScene:        "",
		ObsSourceName:   "Widget Stats v2",
	}
}

func defaultRoles() map[string]RoleStats {
	return map[string]RoleStats{
		RoleTank:    {},
		RoleSupport: {},
		RoleDamage:  {},
	}
}

func DefaultState() State {
	return State{
		Game:      GameOverwatch,
		Mode:      ModeClassic,
		Role:      RoleTank,
		RoleCycle: append([]string(nil), roleOrder...),
		Roles:     defaultRoles(),
		Saved:     map[string]GameBlob{},
		Queue:     QueueComp,
		OwLadder:  owLadderEmerald,
	}
}

func New(dataDir string) (*Store, error) {
	if err := os.MkdirAll(dataDir, 0o755); err != nil {
		return nil, err
	}
	s := &Store{
		dir:      dataDir,
		state:    DefaultState(),
		settings: DefaultSettings(),
		now:      time.Now,
	}
	s.loadHistory()
	_ = s.loadJSON("state.json", &s.state)
	_ = s.loadJSON("settings.json", &s.settings)
	if s.migrateOwEmeraldLadder() {
		_ = s.persistState()
	}
	s.clamp()
	s.captureSession(false)
	return s, nil
}

func sessionKey(game, role string) string {
	return game + "/" + role
}

// captureSession records the current ranks of the active game as the session
// baseline. With overwrite=false only missing entries are filled in.
func (s *Store) captureSession(overwrite bool) {
	if s.sessionStart == nil {
		s.sessionStart = map[string]int{}
	}
	game := s.state.Game
	if !isValidGame(game) {
		game = GameOverwatch
	}
	set := func(key string, rank int) {
		if _, ok := s.sessionStart[key]; ok && !overwrite {
			return
		}
		s.sessionStart[key] = rank
	}
	set(sessionKey(game, ""), s.state.Rank)
	if game == GameApex {
		return
	}
	for _, id := range roleOrder {
		set(sessionKey(game, id), s.state.Roles[id].Rank)
	}
}

func (s *Store) sessionStartRank(v View) int {
	role := v.Role
	if v.Game == GameApex || v.Mode == ModeClassic {
		role = ""
	}
	if r, ok := s.sessionStart[sessionKey(v.Game, role)]; ok {
		return r
	}
	return v.Rank
}

func shiftOwRankForEmerald(rank int) int {
	if rank >= owEmeraldInsertAt {
		return rank + owEmeraldShift
	}
	return rank
}

func shiftOwRolesForEmerald(roles map[string]RoleStats) map[string]RoleStats {
	if roles == nil {
		return roles
	}
	out := make(map[string]RoleStats, len(roles))
	for k, rs := range roles {
		rs.Rank = shiftOwRankForEmerald(rs.Rank)
		out[k] = rs
	}
	return out
}

// migrateOwEmeraldLadder shifts Overwatch ranks that sat at Diamond+ before Emerald existed.
// Returns true if state was changed and should be saved.
func (s *Store) migrateOwEmeraldLadder() bool {
	if s.state.OwLadder >= owLadderEmerald {
		return false
	}
	if s.state.Game == GameOverwatch {
		s.state.Rank = shiftOwRankForEmerald(s.state.Rank)
		s.state.Roles = shiftOwRolesForEmerald(s.state.Roles)
	}
	if s.state.Saved != nil {
		if blob, ok := s.state.Saved[GameOverwatch]; ok {
			blob.Rank = shiftOwRankForEmerald(blob.Rank)
			blob.Roles = shiftOwRolesForEmerald(blob.Roles)
			s.state.Saved[GameOverwatch] = blob
		}
	}
	s.state.OwLadder = owLadderEmerald
	return true
}

func (s *Store) loadJSON(name string, dest any) error {
	b, err := os.ReadFile(filepath.Join(s.dir, name))
	if err != nil {
		return err
	}
	return json.Unmarshal(b, dest)
}

func (s *Store) saveJSON(name string, v any) error {
	b, err := json.MarshalIndent(v, "", "  ")
	if err != nil {
		return err
	}
	return os.WriteFile(filepath.Join(s.dir, name), b, 0o644)
}

func maxRankFor(game string) int {
	if game == GameApex {
		return MaxRankApex
	}
	return MaxRankOverwatch
}

func clampRank(n int) int {
	return clampRankFor(GameOverwatch, n)
}

func clampRankFor(game string, n int) int {
	if n < 0 {
		return 0
	}
	max := maxRankFor(game) - 1
	if n > max {
		return max
	}
	return n
}

func clampNonNeg(n int) int {
	if n < 0 {
		return 0
	}
	return n
}

func isValidGame(game string) bool {
	return game == GameOverwatch || game == GameApex
}

func isValidRole(id string) bool {
	return id == RoleTank || id == RoleSupport || id == RoleDamage
}

func isValidMode(mode string) bool {
	return mode == ModeClassic || mode == ModeRolesShared || mode == ModeRolesSplit || mode == ModeRolesRotate
}

func normalizeRoleCycle(in []string) []string {
	seen := map[string]bool{}
	out := make([]string, 0, len(roleOrder))
	for _, id := range roleOrder {
		for _, cand := range in {
			if cand == id && !seen[id] {
				seen[id] = true
				out = append(out, id)
				break
			}
		}
	}
	if len(out) == 0 {
		return append([]string(nil), roleOrder...)
	}
	return out
}

func (s *Store) clamp() {
	if !isValidGame(s.state.Game) {
		s.state.Game = GameOverwatch
	}
	if s.state.Game == GameApex {
		// Apex has no role ladder — keep classic display behavior.
		s.state.Mode = ModeClassic
	}
	if !isValidMode(s.state.Mode) {
		s.state.Mode = ModeClassic
	}
	if s.state.Queue != QueueQuick {
		s.state.Queue = QueueComp
	}
	s.state.QP.Wins = clampNonNeg(s.state.QP.Wins)
	s.state.QP.Losses = clampNonNeg(s.state.QP.Losses)
	if !isValidRole(s.state.Role) {
		s.state.Role = RoleTank
	}
	s.state.RoleCycle = normalizeRoleCycle(s.state.RoleCycle)
	if s.state.Mode == ModeRolesRotate {
		inCycle := false
		for _, id := range s.state.RoleCycle {
			if id == s.state.Role {
				inCycle = true
				break
			}
		}
		if !inCycle {
			s.state.Role = s.state.RoleCycle[0]
		}
	}
	if s.state.Roles == nil {
		s.state.Roles = defaultRoles()
	}
	if s.state.Saved == nil {
		s.state.Saved = map[string]GameBlob{}
	}
	for _, id := range roleOrder {
		rs, ok := s.state.Roles[id]
		if !ok {
			s.state.Roles[id] = RoleStats{}
			continue
		}
		rs.Wins = clampNonNeg(rs.Wins)
		rs.Losses = clampNonNeg(rs.Losses)
		rs.Rank = clampRankFor(s.state.Game, rs.Rank)
		s.state.Roles[id] = rs
	}
	s.state.Wins = clampNonNeg(s.state.Wins)
	s.state.Losses = clampNonNeg(s.state.Losses)
	s.state.Rank = clampRankFor(s.state.Game, s.state.Rank)

	if s.settings.FontSize <= 0 {
		s.settings.FontSize = 16
	}
	s.settings.Scale = ClampScale(s.settings.Scale)
	if s.settings.AnimDirection == "" {
		s.settings.AnimDirection = "left"
	}
	if s.settings.ObsHost == "" {
		s.settings.ObsHost = "127.0.0.1"
	}
	if s.settings.ObsPort <= 0 {
		s.settings.ObsPort = 4455
	}
	if s.settings.ObsSourceName == "" {
		s.settings.ObsSourceName = "Widget Stats v2"
	}
	if s.settings.RankFx == "" {
		s.settings.RankFx = "classic"
	}
	if s.settings.FillStyle == "" {
		s.settings.FillStyle = "liquid"
	}
	if s.settings.VesselStyle == "" {
		s.settings.VesselStyle = "classic"
	}
	switch s.settings.VesselStyle {
	case "classic", "royal", "rage", "inferno", "toxic", "nova",
		"fang", "hard", "grim", "solid", "sharp", "award", "medal", "miraqlesan":
		// ok
	case "mascot": // pre-release name of the miraqlesan pair
		s.settings.VesselStyle = "miraqlesan"
	case "brutal", "emoji":
		s.settings.VesselStyle = "fang"
	case "spike", "simple":
		s.settings.VesselStyle = "hard"
	case "shard", "tech", "free", "cross":
		s.settings.VesselStyle = "grim"
	default:
		// Dropped pairs (bones/combat) and unknown values fall back.
		s.settings.VesselStyle = "classic"
	}
	if s.settings.AppearEffect == "" {
		s.settings.AppearEffect = "slide"
	}
	if s.settings.CardFx == "" {
		s.settings.CardFx = DefaultCardFx
	}
	if s.settings.LayoutFx == "" {
		s.settings.LayoutFx = DefaultLayoutFx
	}
	s.settings.LayoutFx = withSceneFx(withNeonFx(s.settings.LayoutFx))
	s.settings.SceneThemes = cleanSceneThemes(s.settings.SceneThemes)
	if !isHexColor(s.settings.NeonColor) {
		s.settings.NeonColor = DefaultNeonColor
	}
	if !isHexColor(s.settings.NeonTextColor) {
		s.settings.NeonTextColor = DefaultNeonTextColor
	}
	if !isHexColor(s.settings.NeonWaveColor) {
		s.settings.NeonWaveColor = DefaultNeonWaveColor
	}
	s.settings.NeonGlow = clampNeonGlow(s.settings.NeonGlow)
	s.settings.NeonTextGlow = clampNeonGlow(s.settings.NeonTextGlow)
	switch s.settings.Layout {
	case "detailed", "mini", "card", "badge", "strip", "minimal", "column", "ring", "slant", "scoreboard", "session",
		"form", "ladder", "roles", "hex", "feed", "tug", "flip", "tcard", "neon",
		"fireworks", "slot", "holo", "comic", "arcade", "newyear", "globe", "aurora":
	default:
		s.settings.Layout = "detailed"
	}
	if s.settings.UiLang != "en" && s.settings.UiLang != "ru" {
		s.settings.UiLang = "ru"
	}
	if s.settings.UiTheme != "light" && s.settings.UiTheme != "dark" {
		s.settings.UiTheme = "dark"
	}
	if s.settings.FillLimit <= 0 {
		s.settings.FillLimit = 10
	}
	if s.settings.FillDurationMs <= 0 {
		s.settings.FillDurationMs = 450
	}
	if s.settings.EmptyDurationMs <= 0 {
		s.settings.EmptyDurationMs = 1800
	}
	if s.settings.NumberAnimMs <= 0 {
		s.settings.NumberAnimMs = 500
	}
	if s.settings.EmptyEffect == "" {
		s.settings.EmptyEffect = "drain"
	}
}

// isHexColor reports a #rgb or #rrggbb colour (what a colour picker sends).
func isHexColor(v string) bool {
	if len(v) != 4 && len(v) != 7 || v[0] != '#' {
		return false
	}
	for _, c := range v[1:] {
		if !strings.ContainsRune("0123456789abcdefABCDEF", c) {
			return false
		}
	}
	return true
}

func (st State) View() (v View) {
	game := st.Game
	if !isValidGame(game) {
		game = GameOverwatch
	}
	v = View{Mode: st.Mode, Role: st.Role, Game: game, Queue: QueueComp}
	if st.Queue == QueueQuick {
		defer func() {
			v.Queue = QueueQuick
			v.Wins, v.Losses = st.QP.Wins, st.QP.Losses
		}()
	}
	if game == GameApex {
		v.Wins, v.Losses, v.Rank = st.Wins, st.Losses, st.Rank
		v.Mode = ModeClassic
		return v
	}
	switch st.Mode {
	case ModeRolesShared, ModeRolesRotate:
		rs := st.Roles[st.Role]
		v.Wins, v.Losses, v.Rank = st.Wins, st.Losses, rs.Rank
	case ModeRolesSplit:
		rs := st.Roles[st.Role]
		v.Wins, v.Losses, v.Rank = rs.Wins, rs.Losses, rs.Rank
	default:
		v.Wins, v.Losses, v.Rank = st.Wins, st.Losses, st.Rank
		v.Mode = ModeClassic
	}
	return v
}

func cloneRoles(in map[string]RoleStats) map[string]RoleStats {
	out := defaultRoles()
	if in == nil {
		return out
	}
	for k, v := range in {
		out[k] = v
	}
	return out
}

func (s *Store) captureBlob() GameBlob {
	return GameBlob{
		Mode:      s.state.Mode,
		Role:      s.state.Role,
		RoleCycle: append([]string(nil), s.state.RoleCycle...),
		Wins:      s.state.Wins,
		Losses:    s.state.Losses,
		Rank:      s.state.Rank,
		Roles:     cloneRoles(s.state.Roles),
		QP:        s.state.QP,
	}
}

func (s *Store) applyBlob(blob GameBlob) {
	s.state.Mode = blob.Mode
	s.state.Role = blob.Role
	s.state.RoleCycle = append([]string(nil), blob.RoleCycle...)
	s.state.Wins = blob.Wins
	s.state.Losses = blob.Losses
	s.state.Rank = blob.Rank
	s.state.Roles = cloneRoles(blob.Roles)
	s.state.QP = blob.QP
}

func (s *Store) SetGame(game string) (Snapshot, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if !isValidGame(game) {
		return Snapshot{}, fmt.Errorf("invalid game %q", game)
	}
	cur := s.state.Game
	if !isValidGame(cur) {
		cur = GameOverwatch
	}
	if game == cur {
		return s.snapLocked(), nil
	}
	if s.state.Saved == nil {
		s.state.Saved = map[string]GameBlob{}
	}
	s.state.Saved[cur] = s.captureBlob()
	if next, ok := s.state.Saved[game]; ok {
		s.applyBlob(next)
	} else {
		def := DefaultState()
		def.Game = game
		if game == GameApex {
			def.Mode = ModeClassic
		}
		s.applyBlob(GameBlob{
			Mode:      def.Mode,
			Role:      def.Role,
			RoleCycle: def.RoleCycle,
			Wins:      0,
			Losses:    0,
			Rank:      0,
			Roles:     defaultRoles(),
		})
	}
	s.state.Game = game
	s.clamp()
	s.captureSession(false)
	s.recent, s.recentQP = nil, nil // results belong to the game they were played in
	if err := s.persistState(); err != nil {
		return Snapshot{}, err
	}
	return s.snapLocked(), nil
}

func (s *Store) CycleGame() (Snapshot, error) {
	s.mu.RLock()
	idx := 0
	for i, g := range gameOrder {
		if g == s.state.Game {
			idx = i
			break
		}
	}
	next := gameOrder[(idx+1)%len(gameOrder)]
	s.mu.RUnlock()
	return s.SetGame(next)
}

// persistSnap saves the state and returns the snapshot (caller holds the lock).
func (s *Store) persistSnap() (Snapshot, error) {
	if err := s.persistState(); err != nil {
		return Snapshot{}, err
	}
	return s.snapLocked(), nil
}

// SetQueue switches the counters between Competitive and Quick Play.
func (s *Store) SetQueue(queue string) (Snapshot, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if queue != QueueComp && queue != QueueQuick {
		return Snapshot{}, fmt.Errorf("invalid queue %q", queue)
	}
	s.state.Queue = queue
	return s.persistSnap()
}

// CycleQueue flips between Competitive and Quick Play.
func (s *Store) CycleQueue() (Snapshot, error) {
	next := QueueQuick
	if s.State().Queue == QueueQuick {
		next = QueueComp
	}
	return s.SetQueue(next)
}

func (s *Store) snapLocked() Snapshot {
	v := s.state.View()
	v.StartRank = s.sessionStartRank(v)
	v.Recent = append([]string{}, (*s.recentPtr())...)
	return Snapshot{State: s.state, Settings: s.settings, View: v}
}

func (s *Store) Dir() string {
	return s.dir
}

func (s *Store) Snapshot() Snapshot {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.snapLocked()
}

func (s *Store) State() State {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.state
}

func (s *Store) Settings() Settings {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.settings
}

func (s *Store) persistState() error {
	return s.saveJSON("state.json", s.state)
}

func (s *Store) persistSettings() error {
	return s.saveJSON("settings.json", s.settings)
}

func (s *Store) rolePtr() *RoleStats {
	rs := s.state.Roles[s.state.Role]
	s.state.Roles[s.state.Role] = rs
	r := s.state.Roles[s.state.Role]
	return &r
}

func (s *Store) getRole(id string) RoleStats {
	if s.state.Roles == nil {
		return RoleStats{}
	}
	return s.state.Roles[id]
}

func (s *Store) setRole(id string, rs RoleStats) {
	if s.state.Roles == nil {
		s.state.Roles = defaultRoles()
	}
	rs.Wins = clampNonNeg(rs.Wins)
	rs.Losses = clampNonNeg(rs.Losses)
	rs.Rank = clampRankFor(s.state.Game, rs.Rank)
	s.state.Roles[id] = rs
}

func (s *Store) AddWin() (Snapshot, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.quick() {
		s.state.QP.Wins++
		s.pushRecent("w")
		s.addMatch(true)
		return s.persistSnap()
	}
	switch s.state.Mode {
	case ModeRolesSplit:
		rs := s.getRole(s.state.Role)
		rs.Wins++
		s.setRole(s.state.Role, rs)
	default:
		s.state.Wins++
	}
	s.pushRecent("w")
	s.addMatch(true)
	if err := s.persistState(); err != nil {
		return Snapshot{}, err
	}
	return s.snapLocked(), nil
}

func (s *Store) AddLoss() (Snapshot, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.quick() {
		s.state.QP.Losses++
		s.pushRecent("l")
		s.addMatch(false)
		return s.persistSnap()
	}
	switch s.state.Mode {
	case ModeRolesSplit:
		rs := s.getRole(s.state.Role)
		rs.Losses++
		s.setRole(s.state.Role, rs)
	default:
		s.state.Losses++
	}
	s.pushRecent("l")
	s.addMatch(false)
	if err := s.persistState(); err != nil {
		return Snapshot{}, err
	}
	return s.snapLocked(), nil
}

func (s *Store) SubWin() (Snapshot, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if v := s.state.View(); v.Wins > 0 {
		s.undoMatch(true)
	}
	if s.quick() {
		s.state.QP.Wins = clampNonNeg(s.state.QP.Wins - 1)
		s.dropRecent("w")
		return s.persistSnap()
	}
	switch s.state.Mode {
	case ModeRolesSplit:
		rs := s.getRole(s.state.Role)
		rs.Wins--
		s.setRole(s.state.Role, rs)
	default:
		s.state.Wins = clampNonNeg(s.state.Wins - 1)
	}
	s.dropRecent("w")
	if err := s.persistState(); err != nil {
		return Snapshot{}, err
	}
	return s.snapLocked(), nil
}

func (s *Store) SubLoss() (Snapshot, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if v := s.state.View(); v.Losses > 0 {
		s.undoMatch(false)
	}
	if s.quick() {
		s.state.QP.Losses = clampNonNeg(s.state.QP.Losses - 1)
		s.dropRecent("l")
		return s.persistSnap()
	}
	switch s.state.Mode {
	case ModeRolesSplit:
		rs := s.getRole(s.state.Role)
		rs.Losses--
		s.setRole(s.state.Role, rs)
	default:
		s.state.Losses = clampNonNeg(s.state.Losses - 1)
	}
	s.dropRecent("l")
	if err := s.persistState(); err != nil {
		return Snapshot{}, err
	}
	return s.snapLocked(), nil
}

// rankRole is the role whose rank the plain rank actions change ("" in classic mode).
func (s *Store) rankRole() string {
	switch s.state.Mode {
	case ModeRolesShared, ModeRolesSplit, ModeRolesRotate:
		return s.state.Role
	}
	return ""
}

func (s *Store) RankUp() (Snapshot, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	role := s.rankRole()
	old := s.rankOf(role)
	max := maxRankFor(s.state.Game) - 1
	switch s.state.Mode {
	case ModeRolesShared, ModeRolesSplit, ModeRolesRotate:
		rs := s.getRole(s.state.Role)
		if rs.Rank < max {
			rs.Rank++
		}
		s.setRole(s.state.Role, rs)
	default:
		if s.state.Rank < max {
			s.state.Rank++
		}
	}
	s.noteRank(role, old)
	if err := s.persistState(); err != nil {
		return Snapshot{}, err
	}
	return s.snapLocked(), nil
}

func (s *Store) RankDown() (Snapshot, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	role := s.rankRole()
	old := s.rankOf(role)
	switch s.state.Mode {
	case ModeRolesShared, ModeRolesSplit, ModeRolesRotate:
		rs := s.getRole(s.state.Role)
		if rs.Rank > 0 {
			rs.Rank--
		}
		s.setRole(s.state.Role, rs)
	default:
		if s.state.Rank > 0 {
			s.state.Rank--
		}
	}
	s.noteRank(role, old)
	if err := s.persistState(); err != nil {
		return Snapshot{}, err
	}
	return s.snapLocked(), nil
}

// RankUpRole bumps rank for an explicit role (Stream Deck / hotkeys), independent of current selection.
func (s *Store) RankUpRole(role string) (Snapshot, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if !isValidRole(role) {
		return Snapshot{}, fmt.Errorf("invalid role %q", role)
	}
	rs := s.getRole(role)
	old := rs.Rank
	if rs.Rank < maxRankFor(s.state.Game)-1 {
		rs.Rank++
	}
	s.setRole(role, rs)
	s.noteRank(role, old)
	if err := s.persistState(); err != nil {
		return Snapshot{}, err
	}
	return s.snapLocked(), nil
}

// RankDownRole lowers rank for an explicit role (Stream Deck / hotkeys).
func (s *Store) RankDownRole(role string) (Snapshot, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if !isValidRole(role) {
		return Snapshot{}, fmt.Errorf("invalid role %q", role)
	}
	rs := s.getRole(role)
	old := rs.Rank
	if rs.Rank > 0 {
		rs.Rank--
	}
	s.setRole(role, rs)
	s.noteRank(role, old)
	if err := s.persistState(); err != nil {
		return Snapshot{}, err
	}
	return s.snapLocked(), nil
}

func (s *Store) Reset() (Snapshot, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.quick() {
		// Quick Play has no rank: only its own counters and form start over.
		s.state.QP = QPStats{}
		s.recentQP = nil
		return s.persistSnap()
	}
	switch s.state.Mode {
	case ModeRolesSplit:
		rs := s.getRole(s.state.Role)
		rs.Wins = 0
		rs.Losses = 0
		s.setRole(s.state.Role, rs)
	default:
		s.state.Wins = 0
		s.state.Losses = 0
	}
	// Resetting the counters starts a new session.
	s.captureSession(true)
	s.recent = nil
	if err := s.persistState(); err != nil {
		return Snapshot{}, err
	}
	return s.snapLocked(), nil
}

func (s *Store) SetRank(rank int) (Snapshot, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	role := s.rankRole()
	old := s.rankOf(role)
	rank = clampRankFor(s.state.Game, rank)
	switch s.state.Mode {
	case ModeRolesShared, ModeRolesSplit, ModeRolesRotate:
		rs := s.getRole(s.state.Role)
		rs.Rank = rank
		s.setRole(s.state.Role, rs)
	default:
		s.state.Rank = rank
	}
	s.noteRank(role, old)
	if err := s.persistState(); err != nil {
		return Snapshot{}, err
	}
	return s.snapLocked(), nil
}

// AutoRole names for SetAutoRank: the role queue roles plus open queue.
const AutoRoleOpen = "open"

// SetAutoRank stores a rank read from the game (auto rank, alpha). The role is the
// one actually played, not the selected one: role modes update that role's rank
// (open queue is ignored there), classic mode keeps one rank for everything.
// applied is false when the mode has nowhere to put it; old is the previous rank.
func (s *Store) SetAutoRank(role string, rank int) (snap Snapshot, old int, applied bool, err error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.state.Game != GameOverwatch {
		return s.snapLocked(), 0, false, nil
	}
	rank = clampRankFor(s.state.Game, rank)
	// "TOP 500" on the progress screen has no place: keep the one set by hand.
	keepTop := func(old int) int {
		if rank == autoRankTop500 && old >= autoRankTop500 {
			return old
		}
		return rank
	}
	switch s.state.Mode {
	case ModeRolesShared, ModeRolesSplit, ModeRolesRotate:
		if !isValidRole(role) {
			s.noteAutoRank(role, rank, NoRank) // open queue: the history has a place for it
			return s.snapLocked(), 0, false, nil
		}
		rs := s.getRole(role)
		old = rs.Rank
		s.noteAutoRank(role, keepTop(old), old)
		rs.Rank = keepTop(old)
		s.setRole(role, rs)
		// Shared/split show one role: follow the one being played.
		if s.state.Mode != ModeRolesRotate {
			s.state.Role = role
		}
	default:
		if role != AutoRoleOpen && !isValidRole(role) {
			return s.snapLocked(), 0, false, nil
		}
		old = s.state.Rank
		s.noteAutoRank(role, keepTop(old), NoRank) // one rank for all roles: old may be another role's
		s.state.Rank = keepTop(old)
	}
	if err := s.persistState(); err != nil {
		return Snapshot{}, old, false, err
	}
	return s.snapLocked(), old, true, nil
}

// AutoRankPrior is the rank SetAutoRank would replace for role (ok false when
// the mode has nowhere to put it): auto rank expects the match to end on it or
// next to it.
func (s *Store) AutoRankPrior(role string) (int, bool) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	if s.state.Game != GameOverwatch {
		return 0, false
	}
	switch s.state.Mode {
	case ModeRolesShared, ModeRolesSplit, ModeRolesRotate:
		if !isValidRole(role) {
			return 0, false
		}
		return s.getRole(role).Rank, true
	default:
		if role != AutoRoleOpen && !isValidRole(role) {
			return 0, false
		}
		return s.state.Rank, true
	}
}

// MoveRoleResult moves one win or loss between roles (split mode only): the auto
// result was counted on the selected role before the game showed the role played.
func (s *Store) MoveRoleResult(from, to, outcome string) (Snapshot, bool, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.state.Mode != ModeRolesSplit || from == to || !isValidRole(from) || !isValidRole(to) {
		return s.snapLocked(), false, nil
	}
	src, dst := s.getRole(from), s.getRole(to)
	switch outcome {
	case "win":
		if src.Wins <= 0 {
			return s.snapLocked(), false, nil
		}
		src.Wins--
		dst.Wins++
	case "loss":
		if src.Losses <= 0 {
			return s.snapLocked(), false, nil
		}
		src.Losses--
		dst.Losses++
	default:
		return s.snapLocked(), false, nil
	}
	s.setRole(from, src)
	s.setRole(to, dst)
	if err := s.persistState(); err != nil {
		return Snapshot{}, false, err
	}
	return s.snapLocked(), true, nil
}

func (s *Store) CycleMode() (Snapshot, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.state.Game == GameApex {
		return s.snapLocked(), nil
	}
	idx := 0
	for i, m := range modeOrder {
		if m == s.state.Mode {
			idx = i
			break
		}
	}
	s.state.Mode = modeOrder[(idx+1)%len(modeOrder)]
	s.clamp()
	if err := s.persistState(); err != nil {
		return Snapshot{}, err
	}
	return s.snapLocked(), nil
}

func (s *Store) CycleRole() (Snapshot, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.state.Game == GameApex {
		return s.snapLocked(), nil
	}
	order := roleOrder
	if s.state.Mode == ModeRolesRotate {
		order = s.state.RoleCycle
		if len(order) == 0 {
			order = roleOrder
		}
	}
	idx := 0
	for i, r := range order {
		if r == s.state.Role {
			idx = i
			break
		}
	}
	s.state.Role = order[(idx+1)%len(order)]
	if err := s.persistState(); err != nil {
		return Snapshot{}, err
	}
	return s.snapLocked(), nil
}

func (s *Store) SetMode(mode string) (Snapshot, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.state.Game == GameApex {
		s.state.Mode = ModeClassic
	} else {
		s.state.Mode = mode
	}
	s.clamp()
	if err := s.persistState(); err != nil {
		return Snapshot{}, err
	}
	return s.snapLocked(), nil
}

func (s *Store) SetRole(role string) (Snapshot, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.state.Role = role
	s.clamp()
	if err := s.persistState(); err != nil {
		return Snapshot{}, err
	}
	return s.snapLocked(), nil
}

func (s *Store) SetRoleCycle(roles []string) (Snapshot, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.state.RoleCycle = roles
	s.clamp()
	if err := s.persistState(); err != nil {
		return Snapshot{}, err
	}
	return s.snapLocked(), nil
}

func (s *Store) SetState(st State) (Snapshot, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.state = st
	s.clamp()
	s.captureSession(false)
	if err := s.persistState(); err != nil {
		return Snapshot{}, err
	}
	return s.snapLocked(), nil
}

func (s *Store) UpdateSettings(next Settings) (Snapshot, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.settings = next
	s.clamp()
	if err := s.persistSettings(); err != nil {
		return Snapshot{}, err
	}
	return s.snapLocked(), nil
}

// Widget scale limits, in percent.
const (
	MinScale = 25
	MaxScale = 500
)

// ClampScale keeps a widget scale in range; 0 (not set) means 100.
func ClampScale(v int) int {
	switch {
	case v <= 0:
		return 100
	case v < MinScale:
		return MinScale
	case v > MaxScale:
		return MaxScale
	}
	return v
}
