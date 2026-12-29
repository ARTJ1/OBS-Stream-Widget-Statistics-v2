package owtracker

import "image"

// The post-match pages have an orange Continue button at the bottom, in the same
// place in every language and on every hero's background. It is up about a second
// before the rank shows, so it tells when frames are worth taking faster, for the
// price of a few pixels.
var rankButtonBox = [4]float64{0.52, 0.885, 0.085, 0.045}

// continueButtonUp reports whether most of the button's box is orange and the
// strips above and below it are not (orange ground in a match fills all three).
func continueButtonUp(img image.Image) bool {
	box := rankButtonBox
	above, below := box, box
	above[1], above[3] = 0.845, 0.02
	below[1], below[3] = 0.955, 0.02
	return orangeShare(img, box) >= 0.5 && orangeShare(img, above) < 0.2 && orangeShare(img, below) < 0.2
}

// orangeShare is the share of button-orange pixels in c (fractions of the 16:9
// game area), from a small grid of samples.
func orangeShare(img image.Image, c [4]float64) float64 {
	const cols, rows = 24, 8
	b := img.Bounds()
	x, y, w, h := bannerBounds(0, 0, b.Dx(), b.Dy())
	n := 0
	for j := 0; j < rows; j++ {
		for i := 0; i < cols; i++ {
			fx := c[0] + c[2]*(float64(i)+0.5)/cols
			fy := c[1] + c[3]*(float64(j)+0.5)/rows
			r, g, bl, _ := img.At(b.Min.X+x+int(fx*float64(w)), b.Min.Y+y+int(fy*float64(h))).RGBA()
			r8, g8, b8 := int(r>>8), int(g>>8), int(bl>>8)
			if r8 > 150 && r8-g8 > 70 && g8-b8 > 15 {
				n++
			}
		}
	}
	return float64(n) / (cols * rows)
}
