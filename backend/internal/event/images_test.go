package event

import (
	"bytes"
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/aws/aws-sdk-go-v2/service/dynamodb/types"

	"partyfinder/backend/internal/platform/ddb"
	"partyfinder/backend/internal/platform/logging"
)

// seqLog records the order of store writes, reads and image deletes.
type seqLog struct {
	mu sync.Mutex
	ev []string
}

func (l *seqLog) add(s string) {
	l.mu.Lock()
	l.ev = append(l.ev, s)
	l.mu.Unlock()
}

func (l *seqLog) list() []string {
	l.mu.Lock()
	defer l.mu.Unlock()
	return append([]string(nil), l.ev...)
}

func (l *seqLog) has(prefix string) bool {
	for _, e := range l.list() {
		if strings.HasPrefix(e, prefix) {
			return true
		}
	}
	return false
}

type imgStore struct {
	ddb.Store
	log      *seqLog
	failCond bool
}

func (s *imgStore) GetItem(ctx context.Context, pk, sk string) (ddb.Item, error) {
	s.log.add("get")
	return s.Store.GetItem(ctx, pk, sk)
}

func (s *imgStore) PutItem(ctx context.Context, it ddb.Item, o ddb.PutOptions) error {
	if s.failCond && o.Condition != "attribute_not_exists(PK)" {
		return ddb.ErrConditionFailed
	}
	s.log.add("put")
	return s.Store.PutItem(ctx, it, o)
}

func (s *imgStore) DeleteItem(ctx context.Context, pk, sk string, o ddb.DeleteOptions) error {
	if s.failCond {
		return ddb.ErrConditionFailed
	}
	s.log.add("deleteitem")
	return s.Store.DeleteItem(ctx, pk, sk, o)
}

type fakeDeleter struct {
	log  *seqLog
	errs map[string]error
}

func (d *fakeDeleter) Delete(_ context.Context, key string) error {
	d.log.add("img:" + key)
	return d.errs[key]
}

type imgEnv struct {
	*env
	log  *seqLog
	st   *imgStore
	del  *fakeDeleter
	logb *bytes.Buffer
}

func newImgEnv(t *testing.T) *imgEnv {
	t.Helper()
	l := &seqLog{}
	mem := ddb.NewMemory()
	st := &imgStore{Store: mem, log: l}
	d := &fakeDeleter{log: l, errs: map[string]error{}}
	buf := &bytes.Buffer{}
	mux := http.NewServeMux()
	n := 0
	Register(mux, st, hUserPool, hAdminPool,
		WithClock(func() time.Time { return now }),
		WithIDGenerator(func() string { n++; return fmt.Sprintf("E%03d", n) }),
		WithImageDeleter(d))
	h := logging.Request(logging.NewLogger(buf))(mux)
	// route through the logging middleware so FromContext carries a requestId
	outer := http.NewServeMux()
	outer.Handle("/", h)
	return &imgEnv{env: &env{t: t, mux: outer, store: &hRecStore{Store: mem}, mem: mem}, log: l, st: st, del: d, logb: buf}
}

func ikey(sub string, c byte) string {
	return "images/" + sub + "/01ARZ3NDEKTSV4RRFFQ69G5FA" + string(c) + ".jpg"
}

func (e *imgEnv) seedKeys(id string, keys ...string) {
	e.t.Helper()
	it := mustGet(e.t, e.mem, id)
	var l []types.AttributeValue
	for _, k := range keys {
		l = append(l, &types.AttributeValueMemberS{Value: k})
	}
	it["imageKeys"] = &types.AttributeValueMemberL{Value: l}
	if err := e.mem.PutItem(context.Background(), it, ddb.PutOptions{}); err != nil {
		e.t.Fatal(err)
	}
}

func (e *imgEnv) storedKeys(id string) []string {
	e.t.Helper()
	it, err := e.mem.GetItem(context.Background(), eventPK(id), skMeta)
	if err != nil {
		e.t.Fatal(err)
	}
	ev, err := fromItem(it)
	if err != nil {
		e.t.Fatal(err)
	}
	return ev.ImageKeys
}

func (e *imgEnv) put(sub, id string, keys any, set bool) *httptest.ResponseRecorder {
	b := validBody()
	if set {
		b["imageKeys"] = keys
	}
	c := creator(sub)
	return e.do(&c, "PUT", "/events/"+id, b)
}

func eq(a, b []string) bool { return strings.Join(a, "|") == strings.Join(b, "|") && len(a) == len(b) }

func (e *imgEnv) created(sub string) {
	e.t.Helper()
	c := creator(sub)
	wantStatus(e.t, e.do(&c, "POST", "/events", validBody()), 201, "")
	e.log.mu.Lock()
	e.log.ev = nil
	e.log.mu.Unlock()
}
