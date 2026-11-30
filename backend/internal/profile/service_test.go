package profile

import (
	"context"
	"errors"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"partyfinder/backend/internal/platform/ddb"
)

func newTestService(db ddb.Store, now time.Time) service {
	return service{store: ddbStore{db: db}, now: func() time.Time { return now }}
}

// AC-1: first create stores the item with UTC RFC3339 timestamps.
func TestServiceCreate_New(t *testing.T) {
	db := ddb.NewMemory()
	at := time.Date(2026, 1, 2, 3, 4, 5, 0, time.FixedZone("x", 3600))
	p, created, err := newTestService(db, at).Create(context.Background(), "u1", "Ada", "Lovelace")
	if err != nil || !created {
		t.Fatalf("created=%v err=%v", created, err)
	}
	want := Profile{ID: "u1", FirstName: "Ada", LastName: "Lovelace", CreatedAt: "2026-01-02T02:04:05Z", UpdatedAt: "2026-01-02T02:04:05Z"}
	if p != want {
		t.Fatalf("got %+v, want %+v", p, want)
	}
	got, err := ddbStore{db: db}.Get(context.Background(), "u1")
	if err != nil || got != want {
		t.Fatalf("stored %+v err=%v", got, err)
	}
}

// AC-2: second create returns the existing profile unchanged.
func TestServiceCreate_Existing(t *testing.T) {
	db := ddb.NewMemory()
	ctx := context.Background()
	first, _, _ := newTestService(db, time.Unix(1000, 0)).Create(ctx, "u1", "Ada", "Lovelace")
	p, created, err := newTestService(db, time.Unix(9000, 0)).Create(ctx, "u1", "Other", "Name")
	if err != nil || created {
		t.Fatalf("created=%v err=%v", created, err)
	}
	if p != first {
		t.Fatalf("got %+v, want %+v", p, first)
	}
}

// AC-2: concurrent first calls yield exactly one creation.
func TestServiceCreate_Concurrent(t *testing.T) {
	db := ddb.NewMemory()
	svc := newTestService(db, time.Unix(1000, 0))
	const n = 50
	var created atomic.Int32
	var wg sync.WaitGroup
	for i := 0; i < n; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			_, c, err := svc.Create(context.Background(), "u1", "Ada", "Lovelace")
			if err != nil {
				t.Error(err)
			}
			if c {
				created.Add(1)
			}
		}()
	}
	wg.Wait()
	if created.Load() != 1 {
		t.Fatalf("created %d times, want 1", created.Load())
	}
}

type failingStore struct{ err error }

func (f failingStore) Get(context.Context, string) (Profile, error) { return Profile{}, f.err }
func (f failingStore) PutIfAbsent(context.Context, Profile) error   { return f.err }

func TestServiceCreate_StoreError(t *testing.T) {
	boom := errors.New("boom")
	svc := service{store: failingStore{err: boom}, now: time.Now}
	if _, _, err := svc.Create(context.Background(), "u1", "A", "B"); !errors.Is(err, boom) {
		t.Fatalf("err = %v", err)
	}
}

// AC-5 / AC-6: Get returns the stored profile or the ErrNotFound sentinel.
func TestServiceGet(t *testing.T) {
	db := ddb.NewMemory()
	ctx := context.Background()
	svc := newTestService(db, time.Unix(1000, 0))
	if _, err := svc.Get(ctx, "u1"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("err %v, want ErrNotFound", err)
	}
	want, _, _ := svc.Create(ctx, "u1", "Ada", "Lovelace")
	got, err := svc.Get(ctx, "u1")
	if err != nil || got != want {
		t.Fatalf("got %+v err=%v, want %+v", got, err, want)
	}
}
