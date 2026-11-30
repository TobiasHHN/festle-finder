package event

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"testing"

	"partyfinder/backend/internal/platform/ddb"
)

func (e *imgEnv) resetLog() {
	e.log.mu.Lock()
	e.log.ev = nil
	e.log.mu.Unlock()
}

func TestImagesReplaceKeysOrder(t *testing.T) { // AC-10
	for _, n := range []int{0, 1, 5} {
		e := newImgEnv(t)
		e.created("alice")
		keys := []string{}
		for i := 0; i < n; i++ {
			keys = append(keys, ikey("alice", "ZYXWV"[i]))
		}
		rec := e.put("alice", "E001", keys, true)
		wantStatus(t, rec, 200, "")
		if got := decode[Event](t, rec).ImageKeys; !eq(got, keys) || got == nil {
			t.Fatalf("n=%d response %v", n, got)
		}
		if got := e.storedKeys("E001"); !eq(got, keys) {
			t.Fatalf("n=%d stored %v", n, got)
		}
	}
}

func TestImagesReplaceKeepsWhenAbsentOrNull(t *testing.T) { // AC-11
	e := newImgEnv(t)
	e.created("alice")
	a, b := ikey("alice", 'A'), ikey("alice", 'B')
	e.seedKeys("E001", a, b)
	wantStatus(t, e.put("alice", "E001", nil, false), 200, "")
	wantStatus(t, e.put("alice", "E001", nil, true), 200, "")
	if got := e.storedKeys("E001"); !eq(got, []string{a, b}) {
		t.Fatalf("stored %v", got)
	}
	if e.log.has("img:") {
		t.Fatalf("deleter called: %v", e.log.list())
	}
}

func TestImagesReplaceInvalidList(t *testing.T) { // AC-12
	e := newImgEnv(t)
	e.created("alice")
	a := ikey("alice", 'A')
	e.seedKeys("E001", a)
	e.resetLog()
	cases := map[string][]string{
		"foreign":   {ikey("bob", 'B')},
		"empty":     {""},
		"duplicate": {ikey("alice", 'B'), ikey("alice", 'B')},
		"malformed": {"foo.jpg"},
		"too many": {ikey("alice", 'A'), ikey("alice", 'B'), ikey("alice", 'C'),
			ikey("alice", 'D'), ikey("alice", 'E'), ikey("alice", 'F')},
	}
	for name, keys := range cases {
		rec := e.put("alice", "E001", keys, true)
		if rec.Code != 400 {
			t.Fatalf("%s: status %d", name, rec.Code)
		}
		wantStatus(t, rec, 400, "VALIDATION_ERROR")
	}
	if len(e.log.list()) != 0 {
		t.Fatalf("store/deleter touched: %v", e.log.list())
	}
	if got := e.storedKeys("E001"); !eq(got, []string{a}) {
		t.Fatalf("stored %v", got)
	}
}

func TestImagesCreateIgnoresKeys(t *testing.T) { // AC-13
	e := newImgEnv(t)
	c := creator("alice")
	b := validBody()
	b["imageKeys"] = []string{ikey("alice", 'A')}
	rec := e.do(&c, "POST", "/events", b)
	wantStatus(t, rec, 201, "")
	if got := decode[Event](t, rec).ImageKeys; got == nil || len(got) != 0 {
		t.Fatalf("response %v", got)
	}
	if got := e.storedKeys("E001"); len(got) != 0 {
		t.Fatalf("stored %v", got)
	}
}

func TestImagesReplaceForbiddenAndMissing(t *testing.T) { // AC-14
	e := newImgEnv(t)
	e.created("alice")
	e.seedKeys("E001", ikey("alice", 'A'))
	e.resetLog()
	ok := []string{ikey("bob", 'B')}
	wantStatus(t, e.put("bob", "E001", ok, true), 403, "FORBIDDEN")
	wantStatus(t, e.put("bob", "NOPE", ok, true), 404, "EVENT_NOT_FOUND")
	c := creator("alice")
	wantStatus(t, e.do(&c, "DELETE", "/events/E001", nil), 204, "")
	e.resetLog()
	wantStatus(t, e.put("alice", "E001", []string{ikey("alice", 'C')}, true), 404, "EVENT_NOT_FOUND")
	if e.log.has("img:") || e.log.has("put") {
		t.Fatalf("unexpected calls: %v", e.log.list())
	}
}

func TestImagesReplaceDeletesRemovedAfterWrite(t *testing.T) { // AC-15
	e := newImgEnv(t)
	e.created("alice")
	a, b, c := ikey("alice", 'A'), ikey("alice", 'B'), ikey("alice", 'C')
	e.seedKeys("E001", a, b, c)
	e.resetLog()
	wantStatus(t, e.put("alice", "E001", []string{c, a}, true), 200, "")
	if got := e.log.list(); !eq(got, []string{"get", "put", "img:" + b}) {
		t.Fatalf("calls %v", got)
	}
}

func TestImagesDeleteRemovesAllAfterDeleteItem(t *testing.T) { // AC-16
	e := newImgEnv(t)
	e.created("alice")
	a, b := ikey("alice", 'A'), ikey("alice", 'B')
	e.seedKeys("E001", a, b)
	e.resetLog()
	c := creator("alice")
	wantStatus(t, e.do(&c, "DELETE", "/events/E001", nil), 204, "")
	if got := e.log.list(); !eq(got, []string{"get", "deleteitem", "img:" + a, "img:" + b}) {
		t.Fatalf("calls %v", got)
	}
}

func TestImagesConditionFailureNoDelete(t *testing.T) { // AC-17
	e := newImgEnv(t)
	e.created("alice")
	e.seedKeys("E001", ikey("alice", 'A'), ikey("alice", 'B'))
	e.st.failCond = true
	wantStatus(t, e.put("alice", "E001", []string{}, true), 404, "EVENT_NOT_FOUND")
	c := creator("alice")
	wantStatus(t, e.do(&c, "DELETE", "/events/E001", nil), 404, "EVENT_NOT_FOUND")
	if e.log.has("img:") {
		t.Fatalf("deleter called: %v", e.log.list())
	}
}

func warnLines(t *testing.T, buf *bytes.Buffer) []map[string]any {
	t.Helper()
	var out []map[string]any
	for _, ln := range strings.Split(strings.TrimSpace(buf.String()), "\n") {
		if ln == "" {
			continue
		}
		var m map[string]any
		if err := json.Unmarshal([]byte(ln), &m); err != nil {
			t.Fatalf("log line %q: %v", ln, err)
		}
		if m["level"] == "WARN" {
			out = append(out, m)
		}
	}
	return out
}

func TestImagesDeleterErrorsAreBestEffort(t *testing.T) { // AC-17
	e := newImgEnv(t)
	e.created("alice")
	a, b, c := ikey("alice", 'A'), ikey("alice", 'B'), ikey("alice", 'C')
	e.seedKeys("E001", a, b, c)
	e.del.errs[a] = errors.New("boom-a")
	e.del.errs[c] = errors.New("boom-c")
	cl := creator("alice")
	e.resetLog()
	e.logb.Reset()
	wantStatus(t, e.do(&cl, "DELETE", "/events/E001", nil), 204, "")
	if got := e.log.list(); !eq(got, []string{"get", "deleteitem", "img:" + a, "img:" + b, "img:" + c}) {
		t.Fatalf("calls %v", got)
	}
	w := warnLines(t, e.logb)
	if len(w) != 2 {
		t.Fatalf("warn lines = %d: %s", len(w), e.logb.String())
	}
	for i, k := range []string{a, c} {
		m := w[i]
		if m["key"] != k || m["eventId"] != "E001" || m["requestId"] == nil || m["requestId"] == "" ||
			!strings.HasPrefix(fmt.Sprint(m["error"]), "boom-") {
			t.Fatalf("warn %v", m)
		}
	}
	if s := e.logb.String(); strings.Contains(s, "@") || strings.Contains(strings.ToLower(s), "bearer") {
		t.Fatalf("sensitive data in logs: %s", s)
	}

	// PUT path: a failing delete of a removed key still yields 200.
	e2 := newImgEnv(t)
	e2.created("alice")
	e2.seedKeys("E001", a, b)
	e2.del.errs[a] = errors.New("boom-a")
	e2.resetLog()
	e2.logb.Reset()
	wantStatus(t, e2.put("alice", "E001", []string{}, true), 200, "")
	if got := e2.log.list(); !eq(got, []string{"get", "put", "img:" + a, "img:" + b}) {
		t.Fatalf("calls %v", got)
	}
	if n := len(warnLines(t, e2.logb)); n != 1 {
		t.Fatalf("warn lines = %d", n)
	}
}

func TestImagesLegacyKeysSkipped(t *testing.T) { // AC-18
	e := newImgEnv(t)
	e.created("alice")
	legacy1 := "images/other-sub/01ARZ3NDEKTSV4RRFFQ69G5FAV.jpg"
	legacy2 := "foo.jpg"
	own := ikey("alice", 'A')
	e.seedKeys("E001", legacy1, legacy2, own)
	e.resetLog()
	e.logb.Reset()
	c := creator("alice")
	wantStatus(t, e.do(&c, "DELETE", "/events/E001", nil), 204, "")
	if got := e.log.list(); !eq(got, []string{"get", "deleteitem", "img:" + own}) {
		t.Fatalf("calls %v", got)
	}
	w := warnLines(t, e.logb)
	if len(w) != 2 || w[0]["key"] != legacy1 || w[1]["key"] != legacy2 || w[0]["reason"] == nil {
		t.Fatalf("warn %v", w)
	}
}

func TestImagesNilDeleterNoop(t *testing.T) {
	db := ddb.NewMemory()
	s := newSvc(db)
	if _, err := s.Create(context.Background(), "alice", valid()); err != nil {
		t.Fatal(err)
	}
	if err := s.Delete(context.Background(), "alice", "ID001"); err != nil {
		t.Fatal(err)
	}
}
