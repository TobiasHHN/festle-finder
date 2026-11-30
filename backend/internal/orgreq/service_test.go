package orgreq

import (
	"context"
	"encoding/base64"
	"errors"
	"fmt"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/aws/aws-sdk-go-v2/service/dynamodb/types"

	"partyfinder/backend/internal/platform/apierr"
	"partyfinder/backend/internal/platform/cognito"
	"partyfinder/backend/internal/platform/ddb"
)

type clock struct {
	mu sync.Mutex
	t  time.Time
}

func (c *clock) now() time.Time {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.t
}

func (c *clock) advance(d time.Duration) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.t = c.t.Add(d)
}

// fakeGroups records AddToCreator calls; hook runs at call time.
type fakeGroups struct {
	mu    sync.Mutex
	calls []string
	err   error
	hook  func()
}

func (f *fakeGroups) AddToCreator(_ context.Context, username string) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.calls = append(f.calls, username)
	if f.hook != nil {
		f.hook()
	}
	return f.err
}

func (f *fakeGroups) count() int {
	f.mu.Lock()
	defer f.mu.Unlock()
	return len(f.calls)
}

// hookStore wraps a store with optional interception.
type hookStore struct {
	ddb.Store
	beforeUpdate func()
	failUpdate   atomic.Int32 // number of UpdateItem calls to fail
	queries      atomic.Int32
	lastQuery    ddb.QueryInput
	mu           sync.Mutex
}

func (h *hookStore) UpdateItem(ctx context.Context, pk, sk string, in ddb.UpdateInput) (ddb.Item, error) {
	if h.beforeUpdate != nil {
		h.beforeUpdate()
	}
	if h.failUpdate.Load() > 0 {
		h.failUpdate.Add(-1)
		return nil, errors.New("boom")
	}
	return h.Store.UpdateItem(ctx, pk, sk, in)
}

func (h *hookStore) Query(ctx context.Context, in ddb.QueryInput) (ddb.QueryOutput, error) {
	h.queries.Add(1)
	h.mu.Lock()
	h.lastQuery = in
	h.mu.Unlock()
	return h.Store.Query(ctx, in)
}

type env struct {
	mem    *ddb.Memory
	store  *hookStore
	groups *fakeGroups
	clk    *clock
	svc    *Service
}

func newEnv() *env {
	mem := ddb.NewMemory()
	hs := &hookStore{Store: mem}
	g := &fakeGroups{}
	c := &clock{t: time.Date(2026, 5, 1, 10, 0, 0, 0, time.UTC)}
	return &env{mem: mem, store: hs, groups: g, clk: c, svc: NewService(hs, g, c.now)}
}

var validIn = Input{DisplayName: "DJ Test", Contact: "dj@example.com", Note: "hi"}

func (e *env) raw(t *testing.T, sub string) ddb.Item {
	t.Helper()
	it, err := e.mem.GetItem(context.Background(), "USER#"+sub, "ORGREQ")
	if err != nil {
		t.Fatalf("raw get: %v", err)
	}
	return it
}

func s(it ddb.Item, k string) string {
	v, ok := it[k].(*types.AttributeValueMemberS)
	if !ok {
		return "<missing>"
	}
	return v.Value
}

func TestCreateKeysAndFields(t *testing.T) { // AC-1, AC-14
	e := newEnv()
	r, err := e.svc.Create(context.Background(), "sub1", Input{DisplayName: "  DJ Test ", Contact: "dj@example.com"})
	if err != nil {
		t.Fatal(err)
	}
	if r.UserID != "sub1" || r.Status != StatusPending || r.DisplayName != "DJ Test" ||
		r.CreatedAt != "2026-05-01T10:00:00Z" || r.UpdatedAt != r.CreatedAt || r.DecidedBy != nil || r.DecidedAt != nil {
		t.Fatalf("request = %+v", r)
	}
	it := e.raw(t, "sub1")
	if s(it, "GSI2PK") != "ORGREQ#pending" || s(it, "GSI2SK") != r.CreatedAt || s(it, "SK") != "ORGREQ" {
		t.Fatalf("keys wrong: %v", it)
	}
	if _, ok := it["decidedBy"]; ok {
		t.Fatal("decidedBy stored")
	}
	if _, err := e.mem.GetItem(context.Background(), "USER#other", "ORGREQ"); !errors.Is(err, ddb.ErrNotFound) {
		t.Fatal("stored under other sub")
	}
}

func TestCreateValidation(t *testing.T) {
	e := newEnv()
	_, err := e.svc.Create(context.Background(), "u", Input{})
	var ae *apierr.Error
	if !errors.As(err, &ae) || ae.Status != 400 {
		t.Fatalf("err = %v", err)
	}
}

func TestCreateConflicts(t *testing.T) { // AC-3
	e := newEnv()
	ctx := context.Background()
	first, _ := e.svc.Create(ctx, "u", validIn)
	e.clk.advance(time.Hour)
	if _, err := e.svc.Create(ctx, "u", Input{DisplayName: "Other", Contact: "o@example.com"}); !errors.Is(err, ErrPending) {
		t.Fatalf("err = %v", err)
	}
	if got, _ := e.svc.GetMine(ctx, "u"); got != first {
		t.Fatalf("item changed: %+v", got)
	}
	if _, err := e.svc.Approve(ctx, "adm", "u"); err != nil {
		t.Fatal(err)
	}
	if _, err := e.svc.Create(ctx, "u", validIn); !errors.Is(err, ErrAlreadyApproved) {
		t.Fatalf("err = %v", err)
	}
}

func TestCreateConcurrent(t *testing.T) { // AC-3
	e := newEnv()
	var wg sync.WaitGroup
	var ok, pending atomic.Int32
	for i := 0; i < 20; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			_, err := e.svc.Create(context.Background(), "same", validIn)
			switch {
			case err == nil:
				ok.Add(1)
			case errors.Is(err, ErrPending):
				pending.Add(1)
			default:
				t.Errorf("unexpected: %v", err)
			}
		}()
	}
	wg.Wait()
	if ok.Load() != 1 || pending.Load() != 19 {
		t.Fatalf("ok=%d pending=%d", ok.Load(), pending.Load())
	}
}

func TestResubmitAfterReject(t *testing.T) { // AC-4
	e := newEnv()
	ctx := context.Background()
	old, _ := e.svc.Create(ctx, "u", validIn)
	e.clk.advance(time.Hour)
	if _, err := e.svc.Reject(ctx, "adm", "u"); err != nil {
		t.Fatal(err)
	}
	e.clk.advance(time.Hour)
	r, err := e.svc.Create(ctx, "u", Input{DisplayName: "New", Contact: "n@example.com"})
	if err != nil {
		t.Fatal(err)
	}
	if r.Status != StatusPending || r.DecidedBy != nil || r.DecidedAt != nil || r.CreatedAt == old.CreatedAt || r.DisplayName != "New" {
		t.Fatalf("r = %+v", r)
	}
	it := e.raw(t, "u")
	if s(it, "GSI2PK") != "ORGREQ#pending" || s(it, "GSI2SK") != r.CreatedAt {
		t.Fatalf("item = %v", it)
	}
	if _, ok := it["decidedBy"]; ok {
		t.Fatal("decidedBy leaked")
	}
}

func TestGetMine(t *testing.T) { // AC-6
	e := newEnv()
	ctx := context.Background()
	if _, err := e.svc.GetMine(ctx, "u"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("err = %v", err)
	}
	c, _ := e.svc.Create(ctx, "u", validIn)
	got, err := e.svc.GetMine(ctx, "u")
	if err != nil || got != c {
		t.Fatalf("got %+v err %v", got, err)
	}
}

func seed(t *testing.T, e *env, n int) []string {
	t.Helper()
	var ids []string
	for i := 0; i < n; i++ {
		id := fmt.Sprintf("u%d", i)
		if _, err := e.svc.Create(context.Background(), id, validIn); err != nil {
			t.Fatal(err)
		}
		ids = append(ids, id)
		e.clk.advance(time.Second)
	}
	return ids
}

func TestListPagingAndIsolation(t *testing.T) { // AC-7
	e := newEnv()
	ctx := context.Background()
	ids := seed(t, e, 5)
	if _, err := e.svc.Approve(ctx, "adm", "u1"); err != nil {
		t.Fatal(err)
	}
	if _, err := e.svc.Reject(ctx, "adm", "u2"); err != nil {
		t.Fatal(err)
	}

	approved, _, err := e.svc.List(ctx, StatusApproved, 0, "")
	if err != nil || len(approved) != 1 || approved[0].UserID != "u1" {
		t.Fatalf("approved = %+v err %v", approved, err)
	}
	rejected, _, _ := e.svc.List(ctx, StatusRejected, 0, "")
	if len(rejected) != 1 || rejected[0].UserID != "u2" {
		t.Fatalf("rejected = %+v", rejected)
	}
	empty, next, err := e.svc.List(ctx, StatusRejected, 5, "")
	if err != nil || next != nil || empty == nil {
		t.Fatal("bad shape")
	}

	// page through pending (u0, u3, u4) with limit 2
	var got []string
	cursor := ""
	for i := 0; i < 5; i++ {
		items, nxt, err := e.svc.List(ctx, StatusPending, 2, cursor)
		if err != nil {
			t.Fatal(err)
		}
		for _, r := range items {
			got = append(got, r.UserID)
		}
		if nxt == nil {
			cursor = ""
			break
		}
		cursor = *nxt
	}
	if cursor != "" || fmt.Sprint(got) != "[u0 u3 u4]" {
		t.Fatalf("got %v cursor %q", got, cursor)
	}
	_ = ids
}

func TestListPagingFive(t *testing.T) { // AC-7
	e := newEnv()
	ctx := context.Background()
	seed(t, e, 5)
	seen := map[string]int{}
	var order []string
	cursor := ""
	pages := 0
	for {
		items, nxt, err := e.svc.List(ctx, StatusPending, 2, cursor)
		if err != nil {
			t.Fatal(err)
		}
		pages++
		for _, r := range items {
			seen[r.UserID]++
			order = append(order, r.UserID)
		}
		if nxt == nil {
			break
		}
		cursor = *nxt
		if pages > 5 {
			t.Fatal("too many pages")
		}
	}
	if len(seen) != 5 || fmt.Sprint(order) != "[u0 u1 u2 u3 u4]" {
		t.Fatalf("order %v", order)
	}
	for k, v := range seen {
		if v != 1 {
			t.Fatalf("%s seen %d times", k, v)
		}
	}
}

func TestListErrors(t *testing.T) { // AC-7
	e := newEnv()
	ctx := context.Background()
	seed(t, e, 3)
	var ae *apierr.Error
	if _, _, err := e.svc.List(ctx, "bogus", 5, ""); !errors.As(err, &ae) || ae.Message != "status: invalid" {
		t.Fatalf("err = %v", err)
	}
	if _, _, err := e.svc.List(ctx, StatusPending, 5, "!!garbage"); !errors.As(err, &ae) || ae.Message != "cursor: invalid" {
		t.Fatalf("err = %v", err)
	}
	_, next, _ := e.svc.List(ctx, StatusPending, 1, "")
	if next == nil {
		t.Fatal("no cursor")
	}
	if _, _, err := e.svc.List(ctx, StatusApproved, 1, *next); !errors.As(err, &ae) || ae.Message != "cursor: invalid" {
		t.Fatalf("cross-status cursor: %v", err)
	}
	for _, raw := range []string{`{}`, `{"PK":"USER#a"}`, `[1]`,
		`{"PK":"USER#","SK":"ORGREQ","GSI2PK":"ORGREQ#pending","GSI2SK":"x"}`,
		`{"PK":"EVENT#a","SK":"ORGREQ","GSI2PK":"ORGREQ#pending","GSI2SK":"x"}`,
		`{"PK":"USER#a","SK":"META","GSI2PK":"ORGREQ#pending","GSI2SK":"x"}`,
		`{"PK":"USER#a","SK":"ORGREQ","GSI2PK":"ORGREQ#pending","GSI2SK":"x","X":"y"}`,
		`{"PK":"USER#a","SK":"ORGREQ","GSI2PK":"ORGREQ#pending","GSI2SK":1}`,
	} {
		c := base64.RawURLEncoding.EncodeToString([]byte(raw))
		if _, _, err := e.svc.List(ctx, StatusPending, 1, c); !errors.As(err, &ae) {
			t.Errorf("cursor %s accepted", raw)
		}
	}
}

func TestListSingleQuery(t *testing.T) { // AC-7
	e := newEnv()
	seed(t, e, 3)
	if _, _, err := e.svc.List(context.Background(), StatusPending, 10, ""); err != nil {
		t.Fatal(err)
	}
	if e.store.queries.Load() != 1 {
		t.Fatalf("queries = %d", e.store.queries.Load())
	}
	q := e.store.lastQuery
	if q.Index != "GSI2" || q.Key.PKName != "GSI2PK" || q.Key.PKValue != "ORGREQ#pending" || !q.ScanForward {
		t.Fatalf("query = %+v", q)
	}
}

func TestApprove(t *testing.T) { // AC-8
	e := newEnv()
	ctx := context.Background()
	created, _ := e.svc.Create(ctx, "u", validIn)
	e.groups.hook = func() {
		if st := s(e.raw(t, "u"), "status"); st != StatusPending {
			t.Errorf("status at adder call = %s", st)
		}
	}
	e.clk.advance(time.Hour)
	r, err := e.svc.Approve(ctx, "adm", "u")
	if err != nil {
		t.Fatal(err)
	}
	if e.groups.count() != 1 || e.groups.calls[0] != "u" {
		t.Fatalf("calls = %v", e.groups.calls)
	}
	if r.Status != StatusApproved || r.DecidedBy == nil || *r.DecidedBy != "adm" ||
		r.DecidedAt == nil || *r.DecidedAt != "2026-05-01T11:00:00Z" || r.UpdatedAt != *r.DecidedAt || r.CreatedAt != created.CreatedAt {
		t.Fatalf("r = %+v", r)
	}
	if s(e.raw(t, "u"), "GSI2PK") != "ORGREQ#approved" {
		t.Fatal("GSI2PK not updated")
	}
}

func TestReject(t *testing.T) { // AC-9
	e := newEnv()
	ctx := context.Background()
	e.svc.Create(ctx, "u", validIn)
	r, err := e.svc.Reject(ctx, "adm", "u")
	if err != nil || r.Status != StatusRejected || r.DecidedBy == nil || *r.DecidedBy != "adm" {
		t.Fatalf("r = %+v err %v", r, err)
	}
	if e.groups.count() != 0 {
		t.Fatal("adder called")
	}
	if s(e.raw(t, "u"), "GSI2PK") != "ORGREQ#rejected" {
		t.Fatal("GSI2PK not updated")
	}
}

func TestDecideNotFoundAndNotPending(t *testing.T) { // AC-10
	e := newEnv()
	ctx := context.Background()
	if _, err := e.svc.Approve(ctx, "adm", "nobody"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("err = %v", err)
	}
	if _, err := e.svc.Reject(ctx, "adm", "nobody"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("err = %v", err)
	}
	e.svc.Create(ctx, "a", validIn)
	e.svc.Create(ctx, "r", validIn)
	e.svc.Approve(ctx, "adm", "a")
	e.svc.Reject(ctx, "adm", "r")
	before := e.groups.count()
	for _, id := range []string{"a", "r"} {
		if _, err := e.svc.Approve(ctx, "adm", id); !errors.Is(err, ErrNotPending) {
			t.Fatalf("approve %s: %v", id, err)
		}
		if _, err := e.svc.Reject(ctx, "adm", id); !errors.Is(err, ErrNotPending) {
			t.Fatalf("reject %s: %v", id, err)
		}
	}
	if e.groups.count() != before {
		t.Fatal("adder called for non-pending")
	}
}

func TestDecideRace(t *testing.T) { // AC-10
	e := newEnv()
	ctx := context.Background()
	e.svc.Create(ctx, "u", validIn)
	e.store.beforeUpdate = func() {
		e.store.beforeUpdate = nil
		_, err := e.mem.UpdateItem(ctx, "USER#u", "ORGREQ", ddb.UpdateInput{
			Expression: "SET #status = :s, decidedBy = :b, GSI2PK = :g",
			Names:      map[string]string{"#status": "status"},
			Values: ddb.Item{":s": str(StatusApproved), ":b": str("other"),
				":g": str("ORGREQ#approved")},
		})
		if err != nil {
			t.Error(err)
		}
	}
	if _, err := e.svc.Reject(ctx, "adm", "u"); !errors.Is(err, ErrNotPending) {
		t.Fatalf("err = %v", err)
	}
	it := e.raw(t, "u")
	if s(it, "status") != StatusApproved || s(it, "decidedBy") != "other" {
		t.Fatalf("item = %v", it)
	}
}

func TestApproveAdderErrors(t *testing.T) { // AC-11
	e := newEnv()
	ctx := context.Background()
	e.svc.Create(ctx, "u", validIn)

	e.groups.err = errors.New("cognito down")
	if _, err := e.svc.Approve(ctx, "adm", "u"); err == nil {
		t.Fatal("expected error")
	}
	if s(e.raw(t, "u"), "status") != StatusPending {
		t.Fatal("not pending")
	}
	e.groups.err = nil
	if _, err := e.svc.Approve(ctx, "adm", "u"); err != nil {
		t.Fatal(err)
	}

	e.svc.Create(ctx, "ghost", validIn)
	e.groups.err = cognito.ErrUserNotFound
	if _, err := e.svc.Approve(ctx, "adm", "ghost"); !errors.Is(err, cognito.ErrUserNotFound) {
		t.Fatalf("err = %v", err)
	}
	if s(e.raw(t, "ghost"), "status") != StatusPending {
		t.Fatal("ghost not pending")
	}
}

func TestApproveUpdateFailureRetry(t *testing.T) { // AC-11
	e := newEnv()
	ctx := context.Background()
	e.svc.Create(ctx, "u", validIn)
	e.store.failUpdate.Store(1)
	if _, err := e.svc.Approve(ctx, "adm", "u"); err == nil {
		t.Fatal("expected error")
	}
	if e.groups.count() != 1 || s(e.raw(t, "u"), "status") != StatusPending {
		t.Fatal("unexpected state after failed update")
	}
	r, err := e.svc.Approve(ctx, "adm", "u")
	if err != nil || r.Status != StatusApproved {
		t.Fatalf("r = %+v err %v", r, err)
	}
	if e.groups.count() != 2 {
		t.Fatalf("adder calls = %d", e.groups.count())
	}
}

func TestNilClockDefaults(t *testing.T) {
	svc := NewService(ddb.NewMemory(), &fakeGroups{}, nil)
	if _, err := svc.Create(context.Background(), "u", validIn); err != nil {
		t.Fatal(err)
	}
}
