package owtracker

import (
	"image"
	"math"
	"time"
)

// The end-of-match word has two places on the screen. Competitive (and every
// mode with a final score, "2 | 0") shows it above the score; Quick Play has no
// score line and shows the same word in the middle of the screen, 81 px lower at
// 1080p. The banner zone fits only the first one: it cuts the lower third off a
// Quick Play word and the CNN reads nothing at all. So both places are read.
//
// The middle of the screen also shows "ROUND 1 COMPLETE", hero-select and map-vote
// ribbons, and menus, which the Competitive model never had to tell apart (it reads
// them as a defeat or a victory). So this place has its own model, trained on them,
// and the Competitive one stays as it was. On top of that a word must read the same
// at every height of quickZoneShifts (percent of the game height): scenery and menus
// change their reading when the crop moves a little, a real word does not.
var quickZoneShifts = [...]float64{7.5, 6.5, 8.5}

// quickZones are the banner zone moved down to the Quick Play word.
func quickZones(z Zone) (out [len(quickZoneShifts)]Zone) {
	for i, dy := range quickZoneShifts {
		out[i] = z
		out[i].YPct = math.Min(z.YPct+dy, 100-z.HPct)
	}
	return out
}

// bannerCrops are both places of the word, cut out of one frame.
type bannerCrops struct {
	score image.Image
	quick [len(quickZoneShifts)]image.Image
}

func cropBanners(frame image.Image, zone Zone) (c bannerCrops) {
	c.score = cropBannerZone(frame, zone)
	for i, z := range quickZones(zone) {
		c.quick[i] = cropBannerZone(frame, z)
	}
	return c
}

// quickOdds are the lowest win/loss odds over all heights. Without a word the
// first height settles it, so gameplay costs one extra read per frame.
func quickOdds(m *BannerCNN, crops [len(quickZoneShifts)]image.Image) (win, loss float32) {
	if m == nil {
		return 0, 0
	}
	win, loss = 1, 1
	for _, c := range crops {
		_, w, l := m.Classify(c)
		win, loss = min(win, w), min(loss, l)
		if win < cnnFrameP && loss < cnnFrameP {
			break
		}
	}
	return win, loss
}

// bannerVotes keeps one vote per place: frames of one place never add up with
// frames of the other.
type bannerVotes struct {
	score, quick cnnVote
}

// read classifies one frame. The score place goes first, so Competitive is read
// exactly as before; the Quick Play place is used only while the score place shows
// no word.
func (v *bannerVotes) read(score, quick *BannerCNN, at time.Time, c bannerCrops) BannerRead {
	_, sw, sl := score.Classify(c.score)
	qw, ql := quickOdds(quick, c.quick)
	return v.add(at, sw, sl, qw, ql)
}

func (v *bannerVotes) add(at time.Time, scoreWin, scoreLoss, quickWin, quickLoss float32) BannerRead {
	s := v.score.add(at, scoreWin, scoreLoss)
	q := v.quick.add(at, quickWin, quickLoss)
	if s.Likely || !q.Likely {
		return s
	}
	q.Quick = true
	return q
}
