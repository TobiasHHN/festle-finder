package event

import (
	"context"
	"encoding/base64"
	"errors"
	"fmt"
	"testing"
	"time"

	"github.com/aws/aws-sdk-go-v2/service/dynamodb/types"

	"partyfinder/backend/internal/platform/apierr"
	"partyfinder/backend/internal/platform/ddb"
)

func newSvc(db ddb.Store) *Service {
	n := 0
	return NewService(db, func() time.Time { return now }, func() string {
		n++
		return fmt.Sprintf("ID%03d", n)
	})
}

func attr(it ddb.Item, k string) string {
	v, _ := it[k].(*types.AttributeValueMemberS)
	if v == nil {
		return ""
	}
	return v.Value
}

func inputAt(startsAt string) Input {
	in := valid()
	in.StartsAt = startsAt
	return in
}

func mustGet(t *testing.T, db ddb.Store, id string) ddb.Item {
	t.Helper()
	it, err := db.GetItem(context.Background(), "EVENT#"+id, "META")
	if err != nil {
		t.Fatalf("get %s: %v", id, err)
	}
	return it
}

func TestCreateStoresKeys(t *testing.T) {
	db := ddb.NewMemory()
	s := newSvc(db)
	in := valid()
	in.Location = LocationInput{Lat: f64(47.6503), Lng: f64(9.4797)}
	e, err := s.Create(context.Background(), "alice", in)
	if err != nil {
		t.Fatal(err)
	}
	if e.ID != "ID001" || e.OrganizerID != "alice" || e.Status != StatusPublished {
		t.Fatalf("event: %+v", e)
	}
	if e.ImageKeys == nil || len(e.ImageKeys) != 0 || e.Prices == nil || e.Menu == nil {
		t.Fatalf("slices must be empty, not nil: %+v", e)
	}
	ts := now.Format(TimeLayout)
	if e.CreatedAt != ts || e.UpdatedAt != ts {
		t.Fatalf("timestamps: %+v", e)
	}
	it := mustGet(t, db, "ID001")
	want := map[string]string{
		"PK": "EVENT#ID001", "SK": "META",
		"GSI1PK": "GEO#u0qx", "GSI1SK": "2026-07-18T18:00:00Z#ID001",
		"GSI2PK": "ORG#alice", "GSI2SK": "2026-07-18T18:00:00Z#ID001",
		"status": "published", "organizerId": "alice",
	}
	for k, v := range want {
		if got := attr(it, k); got != v {
			t.Errorf("%s = %q, want %q", k, got, v)
		}
	}
	// keys do not leak into Event round trip
	back, err := fromItem(it)
	if err != nil || back.ID != "ID001" || back.ImageKeys == nil {
		t.Fatalf("fromItem: %+v %v", back, err)
	}
}

func TestCreateValidation(t *testing.T) {
	s := newSvc(ddb.NewMemory())
	_, err := s.Create(context.Background(), "alice", inputAt("2026-06-30T18:00:00Z"))
	var ae *apierr.Error
	if !errors.As(err, &ae) || ae.Status != 400 {
		t.Fatalf("want validation error, got %v", err)
	}
}

func TestReplace(t *testing.T) {
	db := ddb.NewMemory()
	s := newSvc(db)
	ctx := context.Background()
	in := valid()
	in.Menu = []MenuItemInput{{Name: "Beer"}}
	if _, err := s.Create(ctx, "alice", in); err != nil {
		t.Fatal(err)
	}
	// seed an imageKey directly
	it := mustGet(t, db, "ID001")
	it["imageKeys"] = &types.AttributeValueMemberL{Value: []types.AttributeValue{&types.AttributeValueMemberS{Value: "k1"}}}
	if err := db.PutItem(ctx, it, ddb.PutOptions{}); err != nil {
		t.Fatal(err)
	}

	later := time.Date(2026, 7, 2, 9, 0, 0, 0, time.UTC)
	s.now = func() time.Time { return later }
	in2 := inputAt("2026-08-01T20:00:00+02:00")
	in2.Location = LocationInput{Lat: f64(47.6503), Lng: f64(9.4797)}
	e, err := s.Replace(ctx, "alice", "ID001", in2)
	if err != nil {
		t.Fatal(err)
	}
	if e.ID != "ID001" || e.OrganizerID != "alice" || e.CreatedAt != now.Format(TimeLayout) ||
		e.UpdatedAt != later.Format(TimeLayout) || len(e.ImageKeys) != 1 || e.ImageKeys[0] != "k1" ||
		e.Menu == nil || len(e.Menu) != 0 || e.StartsAt != "2026-08-01T18:00:00Z" {
		t.Fatalf("event: %+v", e)
	}
	got := mustGet(t, db, "ID001")
	for k, v := range map[string]string{
		"GSI1PK": "GEO#u0qx", "GSI1SK": "2026-08-01T18:00:00Z#ID001",
		"GSI2PK": "ORG#alice", "GSI2SK": "2026-08-01T18:00:00Z#ID001",
	} {
		if attr(got, k) != v {
			t.Errorf("%s = %q, want %q", k, attr(got, k), v)
		}
	}
	back, _ := fromItem(got)
	if back.Menu == nil || len(back.Menu) != 0 || back.Location.Lat != 47.6503 {
		t.Fatalf("stored: %+v", back)
	}
}

func TestForbiddenAndNotFound(t *testing.T) {
	db := ddb.NewMemory()
	s := newSvc(db)
	ctx := context.Background()
	if _, err := s.Create(ctx, "alice", valid()); err != nil {
		t.Fatal(err)
	}
	before := mustGet(t, db, "ID001")

	if _, err := s.Replace(ctx, "bob", "ID001", valid()); !errors.Is(err, ErrForbidden) {
		t.Fatalf("replace: %v", err)
	}
	if err := s.Delete(ctx, "bob", "ID001"); !errors.Is(err, ErrForbidden) {
		t.Fatalf("delete: %v", err)
	}
	after := mustGet(t, db, "ID001")
	if fmt.Sprint(before) != fmt.Sprint(after) {
		t.Fatal("item changed")
	}

	if _, err := s.Replace(ctx, "alice", "nope", valid()); !errors.Is(err, ErrNotFound) {
		t.Fatalf("replace unknown: %v", err)
	}
	if err := s.Delete(ctx, "alice", "nope"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("delete unknown: %v", err)
	}

	// status=deleted seeded directly
	after["status"] = &types.AttributeValueMemberS{Value: StatusDeleted}
	if err := db.PutItem(ctx, after, ddb.PutOptions{}); err != nil {
		t.Fatal(err)
	}
	if _, err := s.Replace(ctx, "alice", "ID001", valid()); !errors.Is(err, ErrNotFound) {
		t.Fatalf("replace deleted: %v", err)
	}
	if err := s.Delete(ctx, "alice", "ID001"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("delete deleted: %v", err)
	}
}

func TestDeleteThenAgain(t *testing.T) {
	db := ddb.NewMemory()
	s := newSvc(db)
	ctx := context.Background()
	if _, err := s.Create(ctx, "alice", valid()); err != nil {
		t.Fatal(err)
	}
	if err := s.Delete(ctx, "alice", "ID001"); err != nil {
		t.Fatal(err)
	}
	if _, err := db.GetItem(ctx, "EVENT#ID001", "META"); !errors.Is(err, ddb.ErrNotFound) {
		t.Fatalf("item still there: %v", err)
	}
	if err := s.Delete(ctx, "alice", "ID001"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("second delete: %v", err)
	}
	if _, err := s.Replace(ctx, "alice", "ID001", valid()); !errors.Is(err, ErrNotFound) {
		t.Fatalf("replace after delete: %v", err)
	}
}

// racyStore returns the original item from GetItem, then runs mutate before
// the next write.
type racyStore struct {
	ddb.Store
	mutate func()
}

func (r *racyStore) GetItem(ctx context.Context, pk, sk string) (ddb.Item, error) {
	it, err := r.Store.GetItem(ctx, pk, sk)
	if err == nil && r.mutate != nil {
		m := r.mutate
		r.mutate = nil
		defer m()
	}
	return it, err
}

func TestRaceConditions(t *testing.T) {
	ctx := context.Background()
	mutations := map[string]func(db *ddb.Memory){
		"owner changed": func(db *ddb.Memory) {
			it, _ := db.GetItem(ctx, "EVENT#ID001", "META")
			it["organizerId"] = &types.AttributeValueMemberS{Value: "mallory"}
			_ = db.PutItem(ctx, it, ddb.PutOptions{})
		},
		"status deleted": func(db *ddb.Memory) {
			it, _ := db.GetItem(ctx, "EVENT#ID001", "META")
			it["status"] = &types.AttributeValueMemberS{Value: StatusDeleted}
			_ = db.PutItem(ctx, it, ddb.PutOptions{})
		},
		"removed": func(db *ddb.Memory) {
			_ = db.DeleteItem(ctx, "EVENT#ID001", "META", ddb.DeleteOptions{})
		},
	}
	for name, mut := range mutations {
		for _, op := range []string{"replace", "delete"} {
			t.Run(name+"/"+op, func(t *testing.T) {
				db := ddb.NewMemory()
				s := newSvc(db)
				if _, err := s.Create(ctx, "alice", valid()); err != nil {
					t.Fatal(err)
				}
				s.db = &racyStore{Store: db, mutate: func() { mut(db) }}
				var err error
				if op == "replace" {
					in := valid()
					in.Title = "Hijacked"
					_, err = s.Replace(ctx, "alice", "ID001", in)
				} else {
					err = s.Delete(ctx, "alice", "ID001")
				}
				if !errors.Is(err, ErrNotFound) {
					t.Fatalf("want ErrNotFound, got %v", err)
				}
				if it, err := db.GetItem(ctx, "EVENT#ID001", "META"); err == nil && attr(it, "title") == "Hijacked" {
					t.Fatal("item overwritten")
				}
			})
		}
	}
}

func seedList(t *testing.T, s *Service, db ddb.Store) {
	t.Helper()
	ctx := context.Background()
	mk := func(sub, startsAt string) string {
		e, err := s.Create(ctx, sub, inputAt(startsAt))
		if err != nil {
			t.Fatal(err)
		}
		return e.ID
	}
	mk("alice", "2026-09-01T10:00:00Z")
	mk("bob", "2026-07-05T10:00:00Z")
	mk("alice", "2026-07-10T10:00:00Z")
	mk("alice", "2026-08-01T10:00:00Z")
	mk("alice", "2026-07-20T10:00:00Z")
	mk("bob", "2026-07-06T10:00:00Z")
	idDeleted := mk("alice", "2026-07-15T10:00:00Z")
	// a past event, seeded directly (create rejects the past)
	past, _ := s.Create(ctx, "alice", inputAt("2026-07-30T10:00:00Z"))
	it := mustGet(t, db, past.ID)
	it["startsAt"] = str("2026-05-01T10:00:00Z")
	it["GSI2SK"] = str("2026-05-01T10:00:00Z#" + past.ID)
	it["GSI1SK"] = str("2026-05-01T10:00:00Z#" + past.ID)
	_ = db.PutItem(ctx, it, ddb.PutOptions{})
	d := mustGet(t, db, idDeleted)
	d["status"] = str(StatusDeleted)
	_ = db.PutItem(ctx, d, ddb.PutOptions{})
}

func TestListMine(t *testing.T) {
	db := ddb.NewMemory()
	s := newSvc(db)
	seedList(t, s, db)
	items, next, err := s.ListMine(context.Background(), "alice", 100, "")
	if err != nil || next != nil {
		t.Fatalf("err=%v next=%v", err, next)
	}
	if len(items) != 6 {
		t.Fatalf("got %d items", len(items))
	}
	deleted := 0
	for i, e := range items {
		if e.OrganizerID != "alice" {
			t.Fatalf("foreign event %+v", e)
		}
		if i > 0 && items[i-1].StartsAt > e.StartsAt {
			t.Fatalf("not ascending: %v", items)
		}
		if e.Status == StatusDeleted {
			deleted++
		}
	}
	if deleted != 1 || items[0].StartsAt != "2026-05-01T10:00:00Z" {
		t.Fatalf("deleted=%d first=%s", deleted, items[0].StartsAt)
	}
	// default limit guard
	if _, _, err := s.ListMine(context.Background(), "alice", 0, ""); err != nil {
		t.Fatal(err)
	}
}

func TestListMinePaging(t *testing.T) {
	db := ddb.NewMemory()
	s := newSvc(db)
	ctx := context.Background()
	for i := 1; i <= 5; i++ {
		if _, err := s.Create(ctx, "alice", inputAt(fmt.Sprintf("2026-08-0%dT10:00:00Z", i))); err != nil {
			t.Fatal(err)
		}
	}
	var sizes []int
	seen := map[string]int{}
	cursor := ""
	for page := 0; page < 10; page++ {
		items, next, err := s.ListMine(ctx, "alice", 2, cursor)
		if err != nil {
			t.Fatal(err)
		}
		sizes = append(sizes, len(items))
		for _, e := range items {
			seen[e.ID]++
		}
		if next == nil {
			break
		}
		cursor = *next
	}
	if fmt.Sprint(sizes) != "[2 2 1]" || len(seen) != 5 {
		t.Fatalf("sizes=%v seen=%v", sizes, seen)
	}
	for id, n := range seen {
		if n != 1 {
			t.Fatalf("%s seen %d times", id, n)
		}
	}
}

func TestListMineCursorRejected(t *testing.T) {
	db := ddb.NewMemory()
	s := newSvc(db)
	ctx := context.Background()
	for i := 1; i <= 3; i++ {
		_, _ = s.Create(ctx, "alice", inputAt(fmt.Sprintf("2026-08-0%dT10:00:00Z", i)))
	}
	_, next, err := s.ListMine(ctx, "alice", 1, "")
	if err != nil || next == nil {
		t.Fatalf("err=%v next=%v", err, next)
	}
	enc := func(s string) string { return base64.RawURLEncoding.EncodeToString([]byte(s)) }
	bad := []struct{ who, cursor string }{
		{"alice", "!!!notbase64"},
		{"alice", enc("not json")},
		{"alice", enc(`{"PK":"a"}`)},
		{"alice", enc(`{"PK":"a","SK":"b","GSI2PK":"ORG#alice","GSI2SK":"c","x":"d"}`)},
		{"alice", enc(`{"PK":1,"SK":"b","GSI2PK":"ORG#alice","GSI2SK":"c"}`)},
		{"bob", *next},
	}
	for _, c := range bad {
		_, _, err := s.ListMine(ctx, c.who, 5, c.cursor)
		var ae *apierr.Error
		if !errors.As(err, &ae) || ae.Status != 400 || ae.Message != "cursor: invalid" {
			t.Errorf("cursor %q for %s: %v", c.cursor, c.who, err)
		}
	}
}

type recStore struct {
	ddb.Store
	queries []ddb.QueryInput
}

func (r *recStore) Query(ctx context.Context, in ddb.QueryInput) (ddb.QueryOutput, error) {
	r.queries = append(r.queries, in)
	return r.Store.Query(ctx, in)
}

func TestListMineSingleQuery(t *testing.T) {
	rec := &recStore{Store: ddb.NewMemory()}
	s := newSvc(rec)
	seedList(t, s, rec)
	rec.queries = nil
	if _, _, err := s.ListMine(context.Background(), "alice", 2, ""); err != nil {
		t.Fatal(err)
	}
	if len(rec.queries) != 1 || rec.queries[0].Index != "GSI2" || !rec.queries[0].ScanForward ||
		rec.queries[0].Key.PKValue != "ORG#alice" {
		t.Fatalf("queries: %+v", rec.queries)
	}
}

func TestDefaultIDGen(t *testing.T) {
	g := defaultIDGen()
	seen := map[string]bool{}
	for i := 0; i < 1000; i++ {
		id := g()
		if len(id) != 26 || seen[id] {
			t.Fatalf("bad id %q", id)
		}
		seen[id] = true
	}
}

type getCountStore struct {
	ddb.Store
	gets    [][2]string
	queries int
}

func (c *getCountStore) GetItem(ctx context.Context, pk, sk string) (ddb.Item, error) {
	c.gets = append(c.gets, [2]string{pk, sk})
	return c.Store.GetItem(ctx, pk, sk)
}

func (c *getCountStore) Query(ctx context.Context, in ddb.QueryInput) (ddb.QueryOutput, error) {
	c.queries++
	return c.Store.Query(ctx, in)
}

func TestGetPublic(t *testing.T) { // 006 AC-3, AC-4, AC-5, AC-7
	ctx := context.Background()
	cs := &getCountStore{Store: ddb.NewMemory()}
	s := newSvc(cs)
	a, err := s.Create(ctx, "alice", valid())
	if err != nil {
		t.Fatal(err)
	}
	b, _ := s.Create(ctx, "alice", valid())
	c, _ := s.Create(ctx, "alice", valid())

	cs.gets, cs.queries = nil, 0
	got, err := s.GetPublic(ctx, a.ID)
	if err != nil || got.ID != a.ID || got.OrganizerID != "alice" {
		t.Fatalf("published: %+v %v", got, err)
	}
	if len(cs.gets) != 1 || cs.gets[0] != [2]string{"EVENT#" + a.ID, "META"} || cs.queries != 0 {
		t.Fatalf("gets=%v queries=%d", cs.gets, cs.queries)
	}

	if _, err := s.GetPublic(ctx, "nope"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("missing: %v", err)
	}
	if err := s.SoftDelete(ctx, "admin", b.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := s.GetPublic(ctx, b.ID); !errors.Is(err, ErrNotFound) {
		t.Fatalf("soft-deleted: %v", err)
	}
	if err := s.Delete(ctx, "alice", c.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := s.GetPublic(ctx, c.ID); !errors.Is(err, ErrNotFound) {
		t.Fatalf("owner-deleted: %v", err)
	}

	s.now = func() time.Time { return now.AddDate(5, 0, 0) }
	if got, err := s.GetPublic(ctx, a.ID); err != nil || got.ID != a.ID {
		t.Fatalf("past event: %+v %v", got, err)
	}
}
