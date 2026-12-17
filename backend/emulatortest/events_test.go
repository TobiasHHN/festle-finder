//go:build emulator

// Event flows of feature 017 (AC-8) over HTTP against the API running on the emulator:
// create, read, list own events, search over several geohash cells, cursor pagination, update,
// delete and 403 for a creator who is not the owner (specs 004, 005, 006).
//
// Every test uses its own creator (sub), a unique city and unique titles, so the tests can run
// again on the same emulator and no old data can interfere. Created events are deleted at cleanup.
package emulatortest

import (
	"net/http"
	"net/url"
	"reflect"
	"regexp"
	"strconv"
	"strings"
	"testing"
	"time"

	"partyfinder/backend/internal/platform/geo"
)

// evEvent is the owner representation of an event (POST/PUT/GET /me/events).
type evEvent struct {
	ID          string `json:"id"`
	OrganizerID string `json:"organizerId"`
	Status      string `json:"status"`
	Title       string `json:"title"`
	Description string `json:"description"`
	Type        string `json:"type"`
	StartsAt    string `json:"startsAt"`
	EndsAt      string `json:"endsAt"`
	Address     struct {
		Street, Zip, City, Country string
	} `json:"address"`
	Location struct{ Lat, Lng float64 } `json:"location"`
	Prices   []struct {
		Label    string
		Amount   int64
		Currency string
	} `json:"prices"`
	Menu       []map[string]any `json:"menu"`
	ImageKeys  []string         `json:"imageKeys"`
	CreatedAt  string           `json:"createdAt"`
	UpdatedAt  string           `json:"updatedAt"`
	DistanceKm float64          `json:"distanceKm"`
}

type evPage struct {
	Items      []evEvent `json:"items"`
	NextCursor *string   `json:"nextCursor"`
}

const evTimeLayout = "2006-01-02T15:04:05Z"

var evULID = regexp.MustCompile(`^[0-9A-HJKMNP-TV-Z]{26}$`)

// evDay returns startsAt n days ahead (UTC, second precision, as the API returns it).
func evDay(n int) string {
	return time.Now().UTC().Truncate(time.Second).Add(time.Duration(n) * 24 * time.Hour).Format(evTimeLayout)
}

// evPayload is a valid body at the given place, in a city that is unique to the test.
func evPayload(title, city string, lat, lng float64, startsAt string) map[string]any {
	p := validEvent(title)
	p["title"] = title
	p["startsAt"] = startsAt
	p["address"] = map[string]any{"street": "Teststrasse 1", "zip": "10115", "city": city, "country": "DE"}
	p["location"] = map[string]any{"lat": lat, "lng": lng}
	return p
}

// evCreate creates an event as the creator and removes it at cleanup.
func evCreate(t *testing.T, sub string, body map[string]any) evEvent {
	t.Helper()
	r := call(t, "POST", "/events", asCreator(sub), body)
	if r.Status != http.StatusCreated {
		t.Fatalf("POST /events: status %d, body %s", r.Status, r.Body)
	}
	var e evEvent
	r.decode(t, &e)
	t.Cleanup(func() { call(t, "DELETE", "/events/"+e.ID, asCreator(sub), nil) })
	return e
}

func evSearchPath(lat, lng, radius float64, city string, limit int, cursor string) string {
	q := url.Values{}
	q.Set("lat", strconv.FormatFloat(lat, 'f', -1, 64))
	q.Set("lng", strconv.FormatFloat(lng, 'f', -1, 64))
	q.Set("radiusKm", strconv.FormatFloat(radius, 'f', -1, 64))
	if city != "" {
		q.Set("city", city)
	}
	if limit > 0 {
		q.Set("limit", strconv.Itoa(limit))
	}
	if cursor != "" {
		q.Set("cursor", cursor)
	}
	return "/events?" + q.Encode()
}

// evWalk follows nextCursor until it is null. path builds the request for a cursor. It fails when
// there are more than maxPages pages (no termination) and returns the pages.
func evWalk(t *testing.T, id identity, path func(cursor string) string, maxPages int) []evPage {
	t.Helper()
	var pages []evPage
	cursor := ""
	for len(pages) <= maxPages {
		r := call(t, "GET", path(cursor), id, nil)
		if r.Status != http.StatusOK {
			t.Fatalf("GET %s: status %d, body %s", path(cursor), r.Status, r.Body)
		}
		var p evPage
		r.decode(t, &p)
		pages = append(pages, p)
		if p.NextCursor == nil {
			return pages
		}
		if *p.NextCursor == "" || *p.NextCursor == cursor {
			t.Fatalf("page %d returned an empty or repeated cursor %q", len(pages), *p.NextCursor)
		}
		cursor = *p.NextCursor
	}
	t.Fatalf("pagination did not terminate within %d pages", maxPages)
	return nil
}

// evIDs flattens pages, failing on duplicates, and returns ids in order.
func evIDs(t *testing.T, pages []evPage) []string {
	t.Helper()
	seen := map[string]bool{}
	var ids []string
	for _, p := range pages {
		for _, e := range p.Items {
			if seen[e.ID] {
				t.Fatalf("event %s returned twice across pages", e.ID)
			}
			seen[e.ID] = true
			ids = append(ids, e.ID)
		}
	}
	return ids
}

func evTitles(items []evEvent) []string {
	out := make([]string, 0, len(items))
	for _, e := range items {
		out = append(out, e.Title)
	}
	return out
}

func TestEventsCreateReadUpdateDelete(t *testing.T) {
	sub := newUser(t, res.UserPoolID)
	city := uniqueID("evcrud")
	startsAt := evDay(20)
	body := evPayload(uniqueID("crud"), city, 52.52, 13.405, startsAt)
	// server-owned fields in the body must be ignored (004 AC-2)
	body["id"] = "01ARZ3NDEKTSV4RRFFQ69G5FAV"
	body["organizerId"] = "someone-else"
	body["status"] = "deleted"
	body["imageKeys"] = []string{"events/x.jpg"}
	body["unknownField"] = 1

	// create (004 AC-1, AC-2)
	before := time.Now().UTC().Add(-2 * time.Second)
	r := call(t, "POST", "/events", asCreator(sub), body)
	if r.Status != http.StatusCreated {
		t.Fatalf("POST /events: status %d, body %s", r.Status, r.Body)
	}
	var created evEvent
	r.decode(t, &created)
	t.Cleanup(func() { call(t, "DELETE", "/events/"+created.ID, asCreator(sub), nil) })
	if !evULID.MatchString(created.ID) || created.ID == "01ARZ3NDEKTSV4RRFFQ69G5FAV" {
		t.Errorf("id %q is not a server-generated ULID", created.ID)
	}
	if created.OrganizerID != sub || created.Status != "published" {
		t.Errorf("organizerId/status = %q/%q, want %q/published", created.OrganizerID, created.Status, sub)
	}
	if len(created.ImageKeys) != 0 || created.ImageKeys == nil {
		t.Errorf("imageKeys = %#v, want []", created.ImageKeys)
	}
	if created.CreatedAt == "" || created.CreatedAt != created.UpdatedAt {
		t.Errorf("createdAt %q and updatedAt %q must be equal and set", created.CreatedAt, created.UpdatedAt)
	}
	if ts, err := time.Parse(time.RFC3339, created.CreatedAt); err != nil || ts.Before(before) || ts.After(time.Now().Add(2*time.Second)) {
		t.Errorf("createdAt %q is not now (UTC): %v", created.CreatedAt, err)
	}
	if created.Title != body["title"] || created.Type != "party" || created.StartsAt != startsAt ||
		created.Address.City != city || created.Address.Street != "Teststrasse 1" || created.Address.Zip != "10115" || created.Address.Country != "DE" ||
		created.Location.Lat != 52.52 || created.Location.Lng != 13.405 ||
		len(created.Prices) != 1 || created.Prices[0].Label != "Entry" || created.Prices[0].Amount != 1000 || created.Prices[0].Currency != "EUR" {
		t.Errorf("created event does not echo the request: %s", r.Body)
	}

	// read (006 AC-1, AC-2): public, shape without internal fields
	for _, id := range []identity{anonymous(), asViewer(newUser(t, res.UserPoolID))} {
		g := call(t, "GET", "/events/"+created.ID, id, nil)
		if g.Status != http.StatusOK {
			t.Fatalf("GET /events/{id}: status %d, body %s", g.Status, g.Body)
		}
		var raw map[string]any
		g.decode(t, &raw)
		for _, k := range []string{"organizerId", "status", "deletedAt", "deletedBy", "distanceKm", "PK", "SK", "GSI1PK", "GSI1SK", "GSI2PK", "GSI2SK"} {
			if _, ok := raw[k]; ok {
				t.Errorf("public event must not contain %q: %s", k, g.Body)
			}
		}
		var got evEvent
		g.decode(t, &got)
		if got.ID != created.ID || got.Title != created.Title || got.StartsAt != startsAt || got.Address.City != city ||
			got.CreatedAt != created.CreatedAt || got.UpdatedAt != created.UpdatedAt ||
			got.Prices == nil || got.Menu == nil || got.ImageKeys == nil {
			t.Errorf("GET differs from created event: %s", g.Body)
		}
	}
	assertError(t, call(t, "GET", "/events/01ARZ3NDEKTSV4RRFFQ69G5FAV", anonymous(), nil), 404, "EVENT_NOT_FOUND") // valid ULID, no item (006 AC-3)
	assertError(t, call(t, "GET", "/events/not-a-ulid", anonymous(), nil), 400, "VALIDATION_ERROR")                // 006 AC-6

	// update (004 AC-5): full replacement
	time.Sleep(1100 * time.Millisecond) // updatedAt has second resolution
	upd := evPayload(uniqueID("crud-upd"), city, 52.53, 13.41, evDay(21))
	upd["type"] = "club"
	upd["endsAt"] = evDay(22)
	upd["description"] = "changed"
	r = call(t, "PUT", "/events/"+created.ID, asCreator(sub), upd)
	if r.Status != http.StatusOK {
		t.Fatalf("PUT: status %d, body %s", r.Status, r.Body)
	}
	var updated evEvent
	r.decode(t, &updated)
	if updated.ID != created.ID || updated.OrganizerID != sub || updated.Status != "published" || updated.CreatedAt != created.CreatedAt {
		t.Errorf("PUT must keep id, organizerId, status, createdAt: %s", r.Body)
	}
	if updated.Title != upd["title"] || updated.Type != "club" || updated.Description != "changed" || updated.StartsAt != upd["startsAt"] ||
		updated.EndsAt != upd["endsAt"] || updated.Location.Lat != 52.53 || updated.Location.Lng != 13.41 {
		t.Errorf("PUT did not replace the fields: %s", r.Body)
	}
	if updated.UpdatedAt <= created.UpdatedAt {
		t.Errorf("updatedAt %q must be later than %q", updated.UpdatedAt, created.UpdatedAt)
	}
	g := call(t, "GET", "/events/"+created.ID, anonymous(), nil)
	var again evEvent
	g.decode(t, &again)
	if again.Title != upd["title"] || again.Type != "club" || again.UpdatedAt != updated.UpdatedAt {
		t.Errorf("GET after PUT is stale: %s", g.Body)
	}
	// omitted optional fields are cleared
	clear := evPayload(updated.Title, city, 52.53, 13.41, evDay(21))
	delete(clear, "description")
	r = call(t, "PUT", "/events/"+created.ID, asCreator(sub), clear)
	var cleared evEvent
	r.decode(t, &cleared)
	if r.Status != 200 || cleared.Description != "" || cleared.EndsAt != "" {
		t.Errorf("omitted description/endsAt must be cleared: %d %s", r.Status, r.Body)
	}
	// validation (004 AC-3, AC-4): nothing is written
	bad := evPayload("x", city, 52.5, 13.4, evDay(-1))
	assertError(t, call(t, "POST", "/events", asCreator(sub), bad), 400, "VALIDATION_ERROR")
	assertError(t, call(t, "POST", "/events", asCreator(sub), []byte("{not json")), 400, "VALIDATION_ERROR")
	noTitle := evPayload("", city, 52.5, 13.4, evDay(5))
	assertError(t, call(t, "PUT", "/events/"+created.ID, asCreator(sub), noTitle), 400, "VALIDATION_ERROR")

	// delete (004 AC-9, AC-7)
	d := call(t, "DELETE", "/events/"+created.ID, asCreator(sub), nil)
	if d.Status != http.StatusNoContent || len(d.Body) != 0 {
		t.Fatalf("DELETE: status %d, body %q, want 204 and no body", d.Status, d.Body)
	}
	assertError(t, call(t, "GET", "/events/"+created.ID, anonymous(), nil), 404, "EVENT_NOT_FOUND")
	assertError(t, call(t, "PUT", "/events/"+created.ID, asCreator(sub), upd), 404, "EVENT_NOT_FOUND")
	assertError(t, call(t, "DELETE", "/events/"+created.ID, asCreator(sub), nil), 404, "EVENT_NOT_FOUND")
	var mine evPage
	call(t, "GET", "/me/events", asCreator(sub), nil).decode(t, &mine)
	if len(mine.Items) != 0 {
		t.Errorf("/me/events still lists the deleted event: %v", evTitles(mine.Items))
	}
}

func TestEventsOwnershipAndRoles(t *testing.T) {
	owner, other := newUser(t, res.UserPoolID), newUser(t, res.UserPoolID)
	city := uniqueID("evown")
	e := evCreate(t, owner, evPayload(uniqueID("own"), city, 52.52, 13.405, evDay(10)))

	// 403 for a creator who does not own the event (004 AC-6); the event stays unchanged
	assertError(t, call(t, "PUT", "/events/"+e.ID, asCreator(other), evPayload("hijacked", city, 52.52, 13.405, evDay(10))), 403, "FORBIDDEN")
	assertError(t, call(t, "DELETE", "/events/"+e.ID, asCreator(other), nil), 403, "FORBIDDEN")
	r := call(t, "GET", "/events/"+e.ID, anonymous(), nil)
	var got evEvent
	r.decode(t, &got)
	if r.Status != 200 || got.Title != e.Title || got.UpdatedAt != e.UpdatedAt {
		t.Errorf("event changed after rejected PUT/DELETE: %d %s", r.Status, r.Body)
	}
	// isolation (004 AC-14)
	var theirs evPage
	call(t, "GET", "/me/events", asCreator(other), nil).decode(t, &theirs)
	if len(theirs.Items) != 0 {
		t.Errorf("creator without events sees %v", evTitles(theirs.Items))
	}

	// roles and token (004 AC-12, AC-13)
	body := evPayload(uniqueID("role"), city, 52.52, 13.405, evDay(10))
	assertError(t, call(t, "POST", "/events", anonymous(), body), 401, "UNAUTHORIZED")
	assertError(t, call(t, "POST", "/events", asViewer(other), body), 403, "FORBIDDEN")
	assertError(t, call(t, "POST", "/events", asAdmin(newUser(t, res.AdminPoolID)), body), 403, "FORBIDDEN")
	assertError(t, call(t, "GET", "/me/events", asViewer(other), nil), 403, "FORBIDDEN")
	assertError(t, call(t, "PUT", "/events/"+e.ID, asViewer(owner), body), 403, "FORBIDDEN")
}

func TestEventsListMineWithCursor(t *testing.T) {
	sub := newUser(t, res.UserPoolID)
	other := newUser(t, res.UserPoolID)
	city := uniqueID("evmine")
	evCreate(t, other, evPayload(uniqueID("foreign"), city, 52.5, 13.4, evDay(2)))
	// created in an order different from startsAt order
	days := []int{14, 11, 13, 12, 15}
	want := map[int]evEvent{}
	for _, d := range days {
		want[d] = evCreate(t, sub, evPayload(uniqueID("mine"), city, 52.5, 13.4, evDay(d)))
	}
	var wantIDs []string
	for _, d := range []int{11, 12, 13, 14, 15} {
		wantIDs = append(wantIDs, want[d].ID)
	}

	pages := evWalk(t, asCreator(sub), func(c string) string {
		p := "/me/events?limit=2"
		if c != "" {
			p += "&cursor=" + url.QueryEscape(c)
		}
		return p
	}, 10)
	if len(pages) != 3 {
		t.Errorf("5 events with limit 2 must take 3 pages, got %d", len(pages))
	}
	for i, p := range pages[:len(pages)-1] {
		if len(p.Items) != 2 {
			t.Errorf("page %d has %d items, want 2", i+1, len(p.Items))
		}
	}
	if last := pages[len(pages)-1]; last.NextCursor != nil {
		t.Errorf("last page has nextCursor %q", *last.NextCursor)
	}
	ids := evIDs(t, pages)
	if !reflect.DeepEqual(ids, wantIDs) {
		t.Errorf("/me/events ids = %v, want %v (startsAt ascending, only own)", ids, wantIDs)
	}
	for _, p := range pages {
		for _, e := range p.Items {
			if e.OrganizerID != sub || e.Status != "published" {
				t.Errorf("foreign or non-published event %s in /me/events", e.ID)
			}
		}
	}
	// default page: everything fits, no cursor
	var all evPage
	call(t, "GET", "/me/events", asCreator(sub), nil).decode(t, &all)
	if len(all.Items) != 5 || all.NextCursor != nil {
		t.Errorf("default page: %d items, cursor %v; want 5 and null", len(all.Items), all.NextCursor)
	}
	// validation (004 AC-11)
	assertError(t, call(t, "GET", "/me/events?limit=0", asCreator(sub), nil), 400, "VALIDATION_ERROR")
	assertError(t, call(t, "GET", "/me/events?limit=101", asCreator(sub), nil), 400, "VALIDATION_ERROR")
	assertError(t, call(t, "GET", "/me/events?cursor=%25%25bad", asCreator(sub), nil), 400, "VALIDATION_ERROR")
}

// Search over several geohash-4 cells (005 AC-2, AC-8, AC-10, AC-11, AC-12).
func TestEventsSearchAcrossCellsAndPagination(t *testing.T) {
	sub := newUser(t, res.UserPoolID)
	city := uniqueID("evgeo")
	const cLat, cLng = 48.0, 10.0
	type spot struct {
		name     string
		lat, lng float64
		day      int
	}
	// startsAt order (A, C, B, D) is not the geographic order
	spots := []spot{
		{"A", 48.00, 10.00, 31}, // 0 km
		{"B", 48.00, 10.35, 33}, // ~26 km
		{"C", 48.20, 10.00, 32}, // ~22 km
		{"D", 47.75, 9.75, 34},  // ~33 km
		{"E", 48.00, 10.80, 30}, // ~60 km, outside the maximal radius
	}
	ev := map[string]evEvent{}
	cells := map[string]bool{}
	for _, s := range spots {
		ev[s.name] = evCreate(t, sub, evPayload(uniqueID("geo-"+s.name), city, s.lat, s.lng, evDay(s.day)))
		if s.name != "E" {
			cells[geo.Encode(s.lat, s.lng, 4)] = true
		}
	}
	// the test only proves something if the matching events really are in different cells
	if len(cells) < 3 {
		t.Fatalf("test data lies in %d geohash-4 cells (%v), need at least 3", len(cells), cells)
	}
	if geo.Encode(cLat, cLng, 4) == geo.Encode(48.0, 10.8, 4) {
		t.Fatalf("outside event must lie in another cell than the center")
	}
	for _, s := range spots[:4] {
		if d := geo.HaversineKm(cLat, cLng, s.lat, s.lng); d > 50 {
			t.Fatalf("spot %s is %.1f km away, test data wrong", s.name, d)
		}
	}
	if d := geo.HaversineKm(cLat, cLng, 48.0, 10.8); d <= 50 {
		t.Fatalf("spot E is %.1f km away, must be outside 50 km", d)
	}

	search := func(radius float64, limit int) []evPage {
		return evWalk(t, anonymous(), func(c string) string { return evSearchPath(cLat, cLng, radius, city, limit, c) }, 10)
	}
	flat := func(pages []evPage) []evEvent {
		var out []evEvent
		for _, p := range pages {
			out = append(out, p.Items...)
		}
		return out
	}

	// radius 50: A..D from four cells, sorted by startsAt (A, C, B, D), E missing
	pages := search(50, 0)
	got := flat(pages)
	wantOrder := []string{ev["A"].ID, ev["C"].ID, ev["B"].ID, ev["D"].ID}
	if ids := evIDs(t, pages); !reflect.DeepEqual(ids, wantOrder) {
		t.Fatalf("radius 50: ids %v, want %v (sorted by startsAt; E outside the radius must be missing)", ids, wantOrder)
	}
	for _, e := range got {
		// shape and distance (005 AC-8)
		var s *spot
		for i := range spots {
			if ev[spots[i].name].ID == e.ID {
				s = &spots[i]
			}
		}
		want := geo.HaversineKm(cLat, cLng, s.lat, s.lng)
		if d := e.DistanceKm - want; d > 0.06 || d < -0.06 {
			t.Errorf("event %s distanceKm = %v, want about %.1f", s.name, e.DistanceKm, want)
		}
		if e.Title != ev[s.name].Title || e.StartsAt != ev[s.name].StartsAt || e.Address.City != city || e.Prices == nil || e.Menu == nil || e.ImageKeys == nil {
			t.Errorf("search item %s has wrong fields: %+v", s.name, e)
		}
	}
	r := call(t, "GET", evSearchPath(cLat, cLng, 50, city, 0, ""), anonymous(), nil)
	var raw struct{ Items []map[string]any }
	r.decode(t, &raw)
	for _, it := range raw.Items {
		for _, k := range []string{"organizerId", "status", "PK", "SK", "GSI1PK", "GSI1SK", "GSI2PK"} {
			if _, ok := it[k]; ok {
				t.Errorf("public search item must not contain %q", k)
			}
		}
		if _, ok := it["distanceKm"]; !ok {
			t.Errorf("public search item lacks distanceKm")
		}
	}
	// a token does not change the result (005 AC-1)
	withToken := flat(evWalk(t, asCreator(sub), func(c string) string { return evSearchPath(cLat, cLng, 50, city, 0, c) }, 10))
	if len(withToken) != len(got) {
		t.Errorf("search with token returns %d items, without %d", len(withToken), len(got))
	}

	// radius 25: only A (0 km) and C (22 km); B (26 km) and D (33 km) are excluded by exact distance
	if ids := evIDs(t, search(25, 0)); !reflect.DeepEqual(ids, []string{ev["A"].ID, ev["C"].ID}) {
		t.Errorf("radius 25: ids %v, want A and C", ids)
	}

	// pagination with limit 1 and 3 over the cells: every event exactly once, same order, finite
	for _, limit := range []int{1, 3} {
		pages := search(50, limit)
		if ids := evIDs(t, pages); !reflect.DeepEqual(ids, wantOrder) {
			t.Errorf("limit %d: ids %v, want %v", limit, ids, wantOrder)
		}
		wantPages := (4 + limit - 1) / limit
		if len(pages) != wantPages {
			t.Errorf("limit %d: %d pages, want %d", limit, len(pages), wantPages)
		}
		for i, p := range pages {
			if len(p.Items) > limit {
				t.Errorf("limit %d: page %d has %d items", limit, i+1, len(p.Items))
			}
			if (i < len(pages)-1) == (p.NextCursor == nil) {
				t.Errorf("limit %d: page %d nextCursor = %v", limit, i+1, p.NextCursor)
			}
		}
	}

	// filters combine: type and city (005 AC-5..AC-7)
	clubBody := evPayload(uniqueID("geo-club"), city, 48.0, 10.0, evDay(35))
	clubBody["type"] = "club"
	club := evCreate(t, sub, clubBody)
	var tp evPage
	call(t, "GET", evSearchPath(cLat, cLng, 50, city, 0, "")+"&type=club", anonymous(), nil).decode(t, &tp)
	if len(tp.Items) != 1 || tp.Items[0].ID != club.ID {
		t.Errorf("type=club: %v, want only the club event", evTitles(tp.Items))
	}
	tp = evPage{}
	call(t, "GET", evSearchPath(cLat, cLng, 50, city, 0, "")+"&type=party", anonymous(), nil).decode(t, &tp)
	if len(tp.Items) != 4 {
		t.Errorf("type=party: %d items %v, want A, B, C, D", len(tp.Items), evTitles(tp.Items))
	}
	tp = evPage{}
	call(t, "GET", evSearchPath(cLat, cLng, 50, city, 0, "")+"&type=party,club", anonymous(), nil).decode(t, &tp)
	if len(tp.Items) != 5 {
		t.Errorf("type=party,club: %d items, want 5", len(tp.Items))
	}
	none := call(t, "GET", evSearchPath(cLat, cLng, 50, city, 0, "")+"&type=festival", anonymous(), nil)
	if none.Status != 200 || !strings.Contains(string(none.Body), `"items":[]`) {
		t.Errorf("type=festival must return an empty list: %d %s", none.Status, none.Body)
	}
	var up evPage
	call(t, "GET", evSearchPath(cLat, cLng, 50, strings.ToUpper(city), 0, ""), anonymous(), nil).decode(t, &up)
	if len(up.Items) != 5 {
		t.Errorf("city is case-insensitive: %d items, want 5", len(up.Items))
	}
	// a city that matches nothing returns an empty list
	var nocity evPage
	call(t, "GET", evSearchPath(cLat, cLng, 50, city+"x", 0, ""), anonymous(), nil).decode(t, &nocity)
	if len(nocity.Items) != 0 {
		t.Errorf("city is a full match, got %d items for %q", len(nocity.Items), city+"x")
	}
	// date range: from after the first event
	from := ev["C"].StartsAt
	var ranged evPage
	call(t, "GET", evSearchPath(cLat, cLng, 50, city, 0, "")+"&from="+url.QueryEscape(from)+"&to="+url.QueryEscape(ev["B"].StartsAt), anonymous(), nil).decode(t, &ranged)
	rids := []string{}
	for _, e := range ranged.Items {
		rids = append(rids, e.ID)
	}
	if !reflect.DeepEqual(rids, []string{ev["C"].ID, ev["B"].ID}) {
		t.Errorf("from/to range: ids %v, want C and B", rids)
	}

	// validation (005 AC-12)
	for _, p := range []string{
		"/events",
		"/events?lat=abc&lng=10",
		"/events?lat=91&lng=10",
		"/events?lat=48&lng=181",
		"/events?lat=48&lng=10&radiusKm=51",
		"/events?lat=48&lng=10&radiusKm=0",
		"/events?lat=48&lng=10&limit=0",
		"/events?lat=48&lng=10&limit=101",
		"/events?lat=48&lng=10&type=nonsense",
		"/events?lat=48&lng=10&from=yesterday",
		"/events?lat=48&lng=10&cursor=" + url.QueryEscape("not a cursor"),
	} {
		assertError(t, call(t, "GET", p, anonymous(), nil), 400, "VALIDATION_ERROR")
	}
	// a cursor of another search is rejected
	first := call(t, "GET", evSearchPath(cLat, cLng, 50, city, 1, ""), anonymous(), nil)
	var fp evPage
	first.decode(t, &fp)
	if fp.NextCursor == nil {
		t.Fatalf("expected a nextCursor for limit=1")
	}
	assertError(t, call(t, "GET", evSearchPath(cLat, cLng, 40, city, 1, *fp.NextCursor), anonymous(), nil), 400, "VALIDATION_ERROR")

	// deleted events disappear from search (005 AC-9)
	if d := call(t, "DELETE", "/events/"+ev["A"].ID, asCreator(sub), nil); d.Status != 204 {
		t.Fatalf("DELETE A: %d %s", d.Status, d.Body)
	}
	if ids := evIDs(t, search(25, 0)); !reflect.DeepEqual(ids, []string{ev["C"].ID, club.ID}) {
		t.Errorf("after deleting A, radius 25: ids %v, want C and the club event", ids)
	}
}
