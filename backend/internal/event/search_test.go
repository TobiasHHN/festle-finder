package event

import (
	"context"
	"errors"
	"fmt"
	"math"
	"reflect"
	"sync"
	"testing"
	"time"

	"partyfinder/backend/internal/platform/apierr"
	"partyfinder/backend/internal/platform/ddb"
	"partyfinder/backend/internal/platform/geo"
)

const (
	cLat = 47.6603
	cLng = 9.1758
)

// dest returns the point distKm from (lat, lng) along bearingDeg.
func dest(lat, lng, distKm, bearingDeg float64) (float64, float64) {
	const r = 6371.0
	rad := math.Pi / 180
	d := distKm / r
	b := bearingDeg * rad
	la1, lo1 := lat*rad, lng*rad
	la2 := math.Asin(math.Sin(la1)*math.Cos(d) + math.Cos(la1)*math.Sin(d)*math.Cos(b))
	lo2 := lo1 + math.Atan2(math.Sin(b)*math.Sin(d)*math.Cos(la1), math.Cos(d)-math.Sin(la1)*math.Sin(la2))
	return la2 / rad, lo2 / rad
}

type seedEv struct {
	id, startsAt, typ, city string
	lat, lng                float64
}

func putEvent(t *testing.T, db ddb.Store, s seedEv) {
	t.Helper()
	if s.typ == "" {
		s.typ = TypeParty
	}
	if s.city == "" {
		s.city = "Konstanz"
	}
	e := Event{
		ID: s.id, OrganizerID: "alice", Status: StatusPublished, Title: "T " + s.id, Type: s.typ,
		StartsAt: s.startsAt, Address: Address{City: s.city, Country: "DE"},
		Location: Location{Lat: s.lat, Lng: s.lng},
		Prices:   []Price{}, Menu: []MenuItem{}, ImageKeys: []string{},
		CreatedAt: "2026-06-01T00:00:00Z", UpdatedAt: "2026-06-01T00:00:00Z",
	}
	it, err := toItem(e)
	if err != nil {
		t.Fatal(err)
	}
	if err := db.PutItem(context.Background(), it, ddb.PutOptions{}); err != nil {
		t.Fatal(err)
	}
}

// putAt seeds an event distKm east of the center.
func putAt(t *testing.T, db ddb.Store, id, startsAt string, distKm float64) {
	t.Helper()
	la, lo := dest(cLat, cLng, distKm, 90)
	putEvent(t, db, seedEv{id: id, startsAt: startsAt, lat: la, lng: lo})
}

func sid(n int) string { return fmt.Sprintf("%026d", n) }

func baseParams() searchParams {
	return searchParams{lat: cLat, lng: cLng, radiusKm: 25, from: now.Format(TimeLayout), limit: 20}
}

func searchSvc(db ddb.Store) *Service {
	return NewService(db, func() time.Time { return now }, nil)
}

func ids(items []PublicEvent) []string {
	out := []string{}
	for _, i := range items {
		out = append(out, i.ID)
	}
	return out
}

func mustSearch(t *testing.T, s *Service, p searchParams, last string) ([]PublicEvent, *string) {
	t.Helper()
	items, next, err := s.Search(context.Background(), p, last)
	if err != nil {
		t.Fatal(err)
	}
	return items, next
}

func TestSearchRadius(t *testing.T) { // AC-2
	db := ddb.NewMemory()
	putAt(t, db, sid(1), "2026-07-10T10:00:00Z", 10)
	putAt(t, db, sid(2), "2026-07-10T11:00:00Z", 24)
	putAt(t, db, sid(3), "2026-07-10T12:00:00Z", 24.99)
	putAt(t, db, sid(4), "2026-07-10T13:00:00Z", 30)
	s := searchSvc(db)
	items, next := mustSearch(t, s, baseParams(), "")
	if got := ids(items); !reflect.DeepEqual(got, []string{sid(1), sid(2), sid(3)}) || next != nil {
		t.Fatalf("default radius: %v next=%v", got, next)
	}
	p := baseParams()
	p.radiusKm = 50
	items, _ = mustSearch(t, s, p, "")
	if len(items) != 4 {
		t.Fatalf("radius 50: %v", ids(items))
	}
}

func TestSearchPastHidden(t *testing.T) { // AC-3
	db := ddb.NewMemory()
	putAt(t, db, sid(1), "2026-06-20T10:00:00Z", 5)
	putAt(t, db, sid(2), "2026-07-20T10:00:00Z", 5)
	items, _ := mustSearch(t, searchSvc(db), baseParams(), "")
	if got := ids(items); !reflect.DeepEqual(got, []string{sid(2)}) {
		t.Fatalf("got %v", got)
	}
}

func TestSearchFromTo(t *testing.T) { // AC-4
	db := ddb.NewMemory()
	putAt(t, db, sid(1), "2026-06-20T10:00:00Z", 5)
	putAt(t, db, sid(2), "2026-07-10T10:00:00Z", 5)
	putAt(t, db, sid(3), "2026-07-11T10:00:00Z", 5)
	putAt(t, db, sid(4), "2026-07-12T10:00:00Z", 5)
	s := searchSvc(db)
	p := baseParams()
	p.from, p.to, p.fromExplicit = "2026-07-10T10:00:00Z", "2026-07-11T10:00:00Z", true
	items, _ := mustSearch(t, s, p, "")
	if got := ids(items); !reflect.DeepEqual(got, []string{sid(2), sid(3)}) {
		t.Fatalf("inclusive range: %v", got)
	}
	p = baseParams()
	p.from, p.fromExplicit = "2026-06-01T00:00:00Z", true
	items, _ = mustSearch(t, s, p, "")
	if len(items) != 4 {
		t.Fatalf("explicit past from: %v", ids(items))
	}
}

func TestSearchTypes(t *testing.T) { // AC-5
	db := ddb.NewMemory()
	for i, ty := range []string{TypeParty, TypeClub, TypeConcert, TypeFestival} {
		la, lo := dest(cLat, cLng, 5, 90)
		putEvent(t, db, seedEv{id: sid(i + 1), startsAt: fmt.Sprintf("2026-07-1%dT10:00:00Z", i), typ: ty, lat: la, lng: lo})
	}
	s := searchSvc(db)
	p := baseParams()
	p.types = []string{TypeClub}
	items, _ := mustSearch(t, s, p, "")
	if got := ids(items); !reflect.DeepEqual(got, []string{sid(2)}) {
		t.Fatalf("single: %v", got)
	}
	p.types = []string{TypeClub, TypeFestival}
	items, _ = mustSearch(t, s, p, "")
	if got := ids(items); !reflect.DeepEqual(got, []string{sid(2), sid(4)}) {
		t.Fatalf("list: %v", got)
	}
	p.types = nil
	items, _ = mustSearch(t, s, p, "")
	if len(items) != 4 {
		t.Fatalf("empty: %v", ids(items))
	}
}

func TestSearchCity(t *testing.T) { // AC-6
	db := ddb.NewMemory()
	la, lo := dest(cLat, cLng, 5, 90)
	putEvent(t, db, seedEv{id: sid(1), startsAt: "2026-07-10T10:00:00Z", city: "Konstanz", lat: la, lng: lo})
	putEvent(t, db, seedEv{id: sid(2), startsAt: "2026-07-10T11:00:00Z", city: "Konstanzer Hof", lat: la, lng: lo})
	putEvent(t, db, seedEv{id: sid(3), startsAt: "2026-07-10T12:00:00Z", city: "Meersburg", lat: la, lng: lo})
	fl, fo := dest(cLat, cLng, 40, 90)
	putEvent(t, db, seedEv{id: sid(4), startsAt: "2026-07-10T13:00:00Z", city: "Konstanz", lat: fl, lng: fo})
	s := searchSvc(db)
	p := baseParams()
	p.city = "konstanz"
	items, _ := mustSearch(t, s, p, "")
	if got := ids(items); !reflect.DeepEqual(got, []string{sid(1)}) {
		t.Fatalf("got %v", got)
	}
	p.radiusKm = 50
	items, _ = mustSearch(t, s, p, "")
	if got := ids(items); !reflect.DeepEqual(got, []string{sid(1), sid(4)}) {
		t.Fatalf("wide: %v", got)
	}
}

func TestSearchCombined(t *testing.T) { // AC-7
	db := ddb.NewMemory()
	la, lo := dest(cLat, cLng, 5, 90)
	fl, fo := dest(cLat, cLng, 40, 90)
	putEvent(t, db, seedEv{id: sid(1), startsAt: "2026-07-10T10:00:00Z", typ: TypeClub, lat: la, lng: lo})
	putEvent(t, db, seedEv{id: sid(2), startsAt: "2026-07-10T10:00:00Z", typ: TypeParty, lat: la, lng: lo})
	putEvent(t, db, seedEv{id: sid(3), startsAt: "2026-07-20T10:00:00Z", typ: TypeClub, lat: la, lng: lo})
	putEvent(t, db, seedEv{id: sid(4), startsAt: "2026-07-10T10:00:00Z", typ: TypeClub, city: "Zurich", lat: la, lng: lo})
	putEvent(t, db, seedEv{id: sid(5), startsAt: "2026-07-10T10:00:00Z", typ: TypeClub, lat: fl, lng: fo})
	p := baseParams()
	p.to, p.types, p.city = "2026-07-15T00:00:00Z", []string{TypeClub}, "konstanz"
	items, _ := mustSearch(t, searchSvc(db), p, "")
	if got := ids(items); !reflect.DeepEqual(got, []string{sid(1)}) {
		t.Fatalf("got %v", got)
	}
}

func TestSearchOrderAndDistance(t *testing.T) { // AC-8
	db := ddb.NewMemory()
	putAt(t, db, sid(3), "2026-07-10T10:00:00Z", 5)
	putAt(t, db, sid(2), "2026-07-10T10:00:00Z", 12.34)
	putAt(t, db, sid(1), "2026-07-09T10:00:00Z", 20)
	items, _ := mustSearch(t, searchSvc(db), baseParams(), "")
	if got := ids(items); !reflect.DeepEqual(got, []string{sid(1), sid(2), sid(3)}) {
		t.Fatalf("order: %v", got)
	}
	if items[1].DistanceKm != 12.3 || items[2].DistanceKm != 5 {
		t.Fatalf("distances: %v %v", items[1].DistanceKm, items[2].DistanceKm)
	}
	if items[0].Prices == nil || items[0].Menu == nil || items[0].ImageKeys == nil {
		t.Fatal("nil slices")
	}
}

func TestToPublicNilSlices(t *testing.T) {
	p := toPublic(Event{}, 1.04)
	if p.Prices == nil || p.Menu == nil || p.ImageKeys == nil || p.DistanceKm != 1 {
		t.Fatalf("%+v", p)
	}
}

func TestSearchDeletedAbsent(t *testing.T) { // AC-9
	db := ddb.NewMemory()
	putAt(t, db, sid(1), "2026-07-10T10:00:00Z", 5)
	putAt(t, db, sid(2), "2026-07-10T11:00:00Z", 5)
	putAt(t, db, sid(3), "2026-07-10T12:00:00Z", 5)
	s := searchSvc(db)
	ctx := context.Background()
	if err := s.SoftDelete(ctx, "admin", sid(1)); err != nil {
		t.Fatal(err)
	}
	if err := s.Delete(ctx, "alice", sid(2)); err != nil {
		t.Fatal(err)
	}
	items, _ := mustSearch(t, s, baseParams(), "")
	if got := ids(items); !reflect.DeepEqual(got, []string{sid(3)}) {
		t.Fatalf("got %v", got)
	}
}

func TestSearchNeighbouringCell(t *testing.T) { // AC-10
	db := ddb.NewMemory()
	home := geo.Encode(cLat, cLng, geoPrecision)
	var la, lo float64
	for d := 1.0; d < 25; d += 0.5 {
		la, lo = dest(cLat, cLng, d, 90)
		if geo.Encode(la, lo, geoPrecision) != home {
			break
		}
	}
	if geo.Encode(la, lo, geoPrecision) == home {
		t.Fatal("no neighbouring cell found")
	}
	putEvent(t, db, seedEv{id: sid(1), startsAt: "2026-07-10T10:00:00Z", lat: la, lng: lo})
	items, _ := mustSearch(t, searchSvc(db), baseParams(), "")
	if len(items) != 1 {
		t.Fatalf("got %v", ids(items))
	}
}

// seedSpread puts 7 events over several cells with start times interleaved.
func seedSpread(t *testing.T, db ddb.Store) []string {
	t.Helper()
	dists := []float64{2, 22, 6, 26, 10, 18, 14}
	bears := []float64{0, 90, 180, 270, 45, 135, 225}
	cellSet := map[string]bool{}
	for i, d := range dists {
		la, lo := dest(cLat, cLng, d, bears[i])
		cellSet[geo.Encode(la, lo, geoPrecision)] = true
		putEvent(t, db, seedEv{id: sid(i + 1), startsAt: fmt.Sprintf("2026-07-1%dT10:00:00Z", i), lat: la, lng: lo})
	}
	if len(cellSet) < 3 {
		t.Fatalf("only %d cells", len(cellSet))
	}
	want := []string{}
	for i := range dists {
		want = append(want, sid(i+1))
	}
	return want
}

func pageAll(t *testing.T, s *Service, p searchParams) []string {
	t.Helper()
	got := []string{}
	last := ""
	for page := 0; page < 60; page++ {
		items, next := mustSearch(t, s, p, last)
		got = append(got, ids(items)...)
		if next == nil {
			return got
		}
		var e *apierr.Error
		last, e = decodeSearchCursor(*next, searchHash(p))
		if e != nil {
			t.Fatal(e)
		}
	}
	t.Fatal("paging did not terminate")
	return nil
}

func TestSearchPaging(t *testing.T) { // AC-11
	for _, readCap := range []int{0, 3} {
		t.Run(fmt.Sprintf("readCap=%d", readCap), func(t *testing.T) {
			db := ddb.NewMemory()
			want := seedSpread(t, db)
			s := searchSvc(db)
			if readCap > 0 {
				s.readCap = readCap
			}
			p := baseParams()
			p.radiusKm = 30
			p.limit = 2
			if got := pageAll(t, s, p); !reflect.DeepEqual(got, want) {
				t.Fatalf("got %v want %v", got, want)
			}
		})
	}
}

func TestSearchPagingDenseFiltered(t *testing.T) { // AC-11, read cap with filtering
	db := ddb.NewMemory()
	la, lo := dest(cLat, cLng, 5, 90)
	want := []string{}
	for i := 0; i < 12; i++ {
		ty := TypeClub
		if i%3 == 0 {
			ty = TypeParty
			want = append(want, sid(i+1))
		}
		putEvent(t, db, seedEv{id: sid(i + 1), startsAt: fmt.Sprintf("2026-07-%02dT10:00:00Z", i+2), typ: ty, lat: la, lng: lo})
	}
	s := searchSvc(db)
	s.readCap = 3
	p := baseParams()
	p.limit = 2
	p.types = []string{TypeParty}
	if got := pageAll(t, s, p); !reflect.DeepEqual(got, want) {
		t.Fatalf("got %v want %v", got, want)
	}
}

type queryRec struct {
	ddb.Store
	mu    sync.Mutex
	calls []ddb.QueryInput
}

func (r *queryRec) Query(ctx context.Context, in ddb.QueryInput) (ddb.QueryOutput, error) {
	r.mu.Lock()
	r.calls = append(r.calls, in)
	r.mu.Unlock()
	return r.Store.Query(ctx, in)
}

func TestSearchQueryShape(t *testing.T) { // AC-13
	rec := &queryRec{Store: ddb.NewMemory()}
	putAt(t, rec, sid(1), "2026-07-10T10:00:00Z", 5)
	s := searchSvc(rec)
	p := baseParams()
	mustSearch(t, s, p, "")
	cells := geo.CoverCells(p.lat, p.lng, p.radiusKm, geoPrecision)
	if len(rec.calls) != len(cells) {
		t.Fatalf("%d queries for %d cells", len(rec.calls), len(cells))
	}
	for _, c := range rec.calls {
		if c.Index != "GSI1" || c.Key.Sort == nil || c.Key.Sort.Op != ddb.SortBetween {
			t.Fatalf("query: %+v", c)
		}
	}

	rec2 := &queryRec{Store: ddb.NewMemory()}
	p.lat, p.lng, p.radiusKm = 85, 0, 50
	_, _, err := searchSvc(rec2).Search(context.Background(), p, "")
	var ae *apierr.Error
	if !errors.As(err, &ae) || ae.Status != 400 || len(rec2.calls) != 0 {
		t.Fatalf("err=%v calls=%d", err, len(rec2.calls))
	}
}
