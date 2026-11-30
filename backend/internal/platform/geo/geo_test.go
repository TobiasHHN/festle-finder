package geo

import (
	"math"
	"strings"
	"testing"
)

func TestEncodeKnown(t *testing.T) {
	tests := []struct {
		name      string
		lat, lng  float64
		precision int
		want      string
	}{
		{"jutland p4", 57.64911, 10.40744, 4, "u4pr"},
		{"jutland p11", 57.64911, 10.40744, 11, "u4pruydqqvj"},
		{"konstanz", 47.6503, 9.4797, 4, "u0qx"},
		{"origin", 0, 0, 4, "s000"},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			if got := Encode(tc.lat, tc.lng, tc.precision); got != tc.want {
				t.Errorf("Encode = %q, want %q", got, tc.want)
			}
		})
	}
}

func TestEncodeCornersAndLengths(t *testing.T) {
	corners := [][2]float64{{90, 180}, {-90, -180}, {90, -180}, {-90, 180}, {100, 200}, {-100, -200}}
	for _, c := range corners {
		for _, p := range []int{1, 4, 12} {
			got := Encode(c[0], c[1], p)
			if len(got) != p {
				t.Errorf("Encode(%v,%v,%d) len = %d", c[0], c[1], p, len(got))
			}
			for _, r := range got {
				if !strings.ContainsRune(base32, r) {
					t.Errorf("Encode(%v,%v,%d) = %q has invalid char %q", c[0], c[1], p, got, r)
				}
			}
		}
	}
}

func TestEncodePrecisionLessThanOne(t *testing.T) {
	if got := Encode(1, 1, 0); got != "" {
		t.Errorf("got %q, want empty", got)
	}
}

func contains(cells []string, c string) bool {
	for _, x := range cells {
		if x == c {
			return true
		}
	}
	return false
}

func destination(lat, lng, bearingDeg, distKm float64) (float64, float64) {
	const rad = math.Pi / 180
	d := distKm / 6371.0088
	b := bearingDeg * rad
	la1, lo1 := lat*rad, lng*rad
	la2 := math.Asin(math.Sin(la1)*math.Cos(d) + math.Cos(la1)*math.Sin(d)*math.Cos(b))
	lo2 := lo1 + math.Atan2(math.Sin(b)*math.Sin(d)*math.Cos(la1), math.Cos(d)-math.Sin(la1)*math.Sin(la2))
	lo := math.Mod(lo2/rad+540, 360) - 180
	return la2 / rad, lo
}

func TestCoverCellsCounts(t *testing.T) {
	tests := []struct {
		name       string
		radius     float64
		minC, maxC int
	}{
		{"konstanz 25km", 25, 6, 12},
		{"konstanz 50km", 50, 1, 40},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			got := CoverCells(47.6603, 9.1758, tc.radius, 4)
			if len(got) < tc.minC || len(got) > tc.maxC {
				t.Errorf("got %d cells, want %d..%d", len(got), tc.minC, tc.maxC)
			}
			for i := 1; i < len(got); i++ {
				if got[i-1] >= got[i] {
					t.Fatalf("not sorted/unique: %v", got)
				}
			}
		})
	}
}

func TestCoverCellsContainsCircle(t *testing.T) {
	centers := []struct {
		name     string
		lat, lng float64
	}{
		{"konstanz-ish", 47.66, 9.17},
		{"origin", 0, 0},
		{"cell border", -90 + 400*0.17578125, -180 + 600*0.3515625},
	}
	for _, c := range centers {
		for _, r := range []float64{5, 25, 50} {
			t.Run(c.name, func(t *testing.T) {
				cells := CoverCells(c.lat, c.lng, r, 4)
				for b := 0; b < 360; b += 10 {
					la, lo := destination(c.lat, c.lng, float64(b), r*0.999999)
					if cell := Encode(la, lo, 4); !contains(cells, cell) {
						t.Errorf("r=%v bearing %d: cell %s (%.5f,%.5f) missing from %v", r, b, cell, la, lo, cells)
					}
				}
			})
		}
	}
}

func TestCoverCellsAntimeridian(t *testing.T) {
	cells := CoverCells(10, 179.9, 25, 4)
	for _, p := range [][2]float64{{10, 179.95}, {10, -179.95}} {
		if c := Encode(p[0], p[1], 4); !contains(cells, c) {
			t.Errorf("cell %s for %v missing from %v", c, p, cells)
		}
	}
}

func TestCoverCellsNearPoleTooMany(t *testing.T) {
	if got := CoverCells(85, 0, 50, 4); len(got) <= 64 {
		t.Errorf("got %d cells, want > 64", len(got))
	}
	if got := CoverCells(0, 0, 20000, 4); len(got) <= 64 {
		t.Errorf("huge radius: got %d cells, want > 64", len(got))
	}
}

func TestHaversineKm(t *testing.T) {
	if d := HaversineKm(47.6603, 9.1758, 47.6503, 9.4797); math.Abs(d-23) > 0.5 {
		t.Errorf("Konstanz-Friedrichshafen = %.3f km, want ~23", d)
	}
	if d := HaversineKm(47.66, 9.17, 47.66, 9.17); d != 0 {
		t.Errorf("same point = %v, want 0", d)
	}
}
