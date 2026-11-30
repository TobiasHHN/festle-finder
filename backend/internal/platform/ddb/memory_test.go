package ddb

import (
	"context"
	"errors"
	"fmt"
	"testing"

	"github.com/aws/aws-sdk-go-v2/service/dynamodb/types"
)

func s(v string) types.AttributeValue { return &types.AttributeValueMemberS{Value: v} }

func mk(pk, sk string, kv ...string) Item {
	it := Item{"PK": s(pk), "SK": s(sk)}
	for i := 0; i+1 < len(kv); i += 2 {
		it[kv[i]] = s(kv[i+1])
	}
	return it
}

func TestMemoryGetPutDelete(t *testing.T) {
	ctx := context.Background()
	m := NewMemory()
	if _, err := m.GetItem(ctx, "a", "b"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("want ErrNotFound, got %v", err)
	}
	if err := m.PutItem(ctx, mk("a", "b", "name", "x"), PutOptions{}); err != nil {
		t.Fatal(err)
	}
	got, err := m.GetItem(ctx, "a", "b")
	if err != nil || got["name"].(*types.AttributeValueMemberS).Value != "x" {
		t.Fatalf("got %v, %v", got, err)
	}
	// returned item is a copy
	got["name"] = s("mutated")
	again, _ := m.GetItem(ctx, "a", "b")
	if again["name"].(*types.AttributeValueMemberS).Value != "x" {
		t.Fatal("store item was mutated through returned map")
	}
	if err := m.DeleteItem(ctx, "a", "b", DeleteOptions{}); err != nil {
		t.Fatal(err)
	}
	if _, err := m.GetItem(ctx, "a", "b"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("want ErrNotFound after delete, got %v", err)
	}
	if err := m.DeleteItem(ctx, "a", "b", DeleteOptions{}); err != nil {
		t.Fatalf("deleting missing item: %v", err)
	}
	if err := m.PutItem(ctx, Item{"PK": s("a")}, PutOptions{}); err == nil {
		t.Fatal("expected error for item without SK")
	}
}

func TestMemoryConditionalPut(t *testing.T) {
	ctx := context.Background()
	m := NewMemory()
	opts := PutOptions{Condition: "attribute_not_exists(PK)"}
	if err := m.PutItem(ctx, mk("a", "b"), opts); err != nil {
		t.Fatal(err)
	}
	if err := m.PutItem(ctx, mk("a", "b"), opts); !errors.Is(err, ErrConditionFailed) {
		t.Fatalf("want ErrConditionFailed, got %v", err)
	}
	named := PutOptions{Condition: "attribute_exists(#p)", Names: map[string]string{"#p": "PK"}}
	if err := m.PutItem(ctx, mk("a", "b", "v", "2"), named); err != nil {
		t.Fatal(err)
	}
	if err := m.PutItem(ctx, mk("z", "z"), named); !errors.Is(err, ErrConditionFailed) {
		t.Fatalf("want ErrConditionFailed, got %v", err)
	}
	if err := m.PutItem(ctx, mk("q", "q"), PutOptions{Condition: "size(x) > 1"}); err == nil || errors.Is(err, ErrConditionFailed) {
		t.Fatalf("want unsupported error, got %v", err)
	}
}

func TestMemoryUpdate(t *testing.T) {
	ctx := context.Background()
	m := NewMemory()
	_ = m.PutItem(ctx, mk("a", "b", "old", "1", "gone", "1"), PutOptions{})
	out, err := m.UpdateItem(ctx, "a", "b", UpdateInput{
		Expression: "SET #n = :n, other = :o REMOVE gone",
		Names:      map[string]string{"#n": "name"},
		Values:     Item{":n": s("N"), ":o": s("O")},
		Condition:  "attribute_exists(PK)",
	})
	if err != nil {
		t.Fatal(err)
	}
	if out["name"].(*types.AttributeValueMemberS).Value != "N" || out["old"] == nil || out["gone"] != nil {
		t.Fatalf("unexpected result %v", out)
	}
	stored, _ := m.GetItem(ctx, "a", "b")
	if stored["other"] == nil {
		t.Fatal("update not persisted")
	}
	_, err = m.UpdateItem(ctx, "x", "y", UpdateInput{
		Expression: "SET v = :v", Values: Item{":v": s("1")}, Condition: "attribute_exists(PK)",
	})
	if !errors.Is(err, ErrConditionFailed) {
		t.Fatalf("want ErrConditionFailed, got %v", err)
	}
	// upsert
	if _, err := m.UpdateItem(ctx, "x", "y", UpdateInput{Expression: "SET v = :v", Values: Item{":v": s("1")}}); err != nil {
		t.Fatal(err)
	}
	if _, err := m.GetItem(ctx, "x", "y"); err != nil {
		t.Fatal(err)
	}
	if _, err := m.UpdateItem(ctx, "x", "y", UpdateInput{Expression: "ADD v :v"}); err == nil {
		t.Fatal("expected unsupported error")
	}
}

func skList(items []Item) []string {
	var r []string
	for _, it := range items {
		r = append(r, it["SK"].(*types.AttributeValueMemberS).Value)
	}
	return r
}

func seed(t *testing.T) *Memory {
	m := NewMemory()
	for _, sk := range []string{"E#1", "E#2", "E#3", "E#4", "M#1"} {
		if err := m.PutItem(context.Background(), mk("P", sk), PutOptions{}); err != nil {
			t.Fatal(err)
		}
	}
	_ = m.PutItem(context.Background(), mk("OTHER", "E#1"), PutOptions{})
	return m
}

func TestMemoryQueryBetweenAndPrefix(t *testing.T) {
	ctx := context.Background()
	m := seed(t)
	out, err := m.Query(ctx, QueryInput{
		Key: KeyCondition{PKName: "PK", PKValue: "P", SKName: "SK",
			Sort: &SortCondition{Op: SortBetween, Value: "E#2", Value2: "E#3"}},
		ScanForward: true,
	})
	if err != nil {
		t.Fatal(err)
	}
	if got := fmt.Sprint(skList(out.Items)); got != "[E#2 E#3]" {
		t.Fatalf("between: %s", got)
	}
	out, _ = m.Query(ctx, QueryInput{
		Key: KeyCondition{PKName: "PK", PKValue: "P", SKName: "SK",
			Sort: &SortCondition{Op: SortBeginsWith, Value: "E#"}},
	})
	if got := fmt.Sprint(skList(out.Items)); got != "[E#4 E#3 E#2 E#1]" {
		t.Fatalf("begins_with desc: %s", got)
	}
	out, _ = m.Query(ctx, QueryInput{Key: KeyCondition{PKName: "PK", PKValue: "P"}, ScanForward: true})
	if len(out.Items) != 5 || out.LastKey != nil {
		t.Fatalf("all: %v %v", skList(out.Items), out.LastKey)
	}
}

func TestMemoryQueryPagination(t *testing.T) {
	ctx := context.Background()
	m := seed(t)
	for _, fwd := range []bool{true, false} {
		var all []string
		var start Item
		pages := 0
		for {
			out, err := m.Query(ctx, QueryInput{
				Key: KeyCondition{PKName: "PK", PKValue: "P"}, Limit: 2, StartKey: start, ScanForward: fwd,
			})
			if err != nil {
				t.Fatal(err)
			}
			pages++
			all = append(all, skList(out.Items)...)
			if out.LastKey == nil {
				break
			}
			start = out.LastKey
		}
		want := "[E#1 E#2 E#3 E#4 M#1]"
		if !fwd {
			want = "[M#1 E#4 E#3 E#2 E#1]"
		}
		if fmt.Sprint(all) != want || pages != 3 {
			t.Fatalf("fwd=%v got %v in %d pages", fwd, all, pages)
		}
	}
}

func TestMemoryQueryIndex(t *testing.T) {
	ctx := context.Background()
	m := NewMemory()
	_ = m.PutItem(ctx, mk("U#1", "PROFILE", "GSI1PK", "EMAIL#a", "GSI1SK", "U#1"), PutOptions{})
	_ = m.PutItem(ctx, mk("E#1", "META", "GSI2PK", "CITY#X", "GSI2SK", "2026-01-02"), PutOptions{})
	_ = m.PutItem(ctx, mk("E#2", "META", "GSI2PK", "CITY#X", "GSI2SK", "2026-01-01"), PutOptions{})
	_ = m.PutItem(ctx, mk("E#3", "META", "GSI2PK", "CITY#X", "GSI2SK", "2026-02-01"), PutOptions{})
	_ = m.PutItem(ctx, mk("E#4", "META"), PutOptions{}) // not in index

	out, err := m.Query(ctx, QueryInput{Index: "GSI1", Key: KeyCondition{PKName: "GSI1PK", PKValue: "EMAIL#a"}, ScanForward: true})
	if err != nil || len(out.Items) != 1 {
		t.Fatalf("gsi1: %v %v", out, err)
	}

	q := QueryInput{
		Index: "GSI2",
		Key: KeyCondition{PKName: "GSI2PK", PKValue: "CITY#X", SKName: "GSI2SK",
			Sort: &SortCondition{Op: SortBetween, Value: "2026-01-01", Value2: "2026-01-31"}},
		ScanForward: true,
	}
	out, _ = m.Query(ctx, q)
	var pks []string
	for _, it := range out.Items {
		pks = append(pks, it["PK"].(*types.AttributeValueMemberS).Value)
	}
	if fmt.Sprint(pks) != "[E#2 E#1]" {
		t.Fatalf("gsi2 between: %v", pks)
	}

	// pagination on the index
	q = QueryInput{Index: "GSI2", Key: KeyCondition{PKName: "GSI2PK", PKValue: "CITY#X"}, Limit: 2, ScanForward: true}
	p1, _ := m.Query(ctx, q)
	if len(p1.Items) != 2 || p1.LastKey == nil || p1.LastKey["GSI2SK"] == nil {
		t.Fatalf("page1: %v", p1)
	}
	q.StartKey = p1.LastKey
	p2, _ := m.Query(ctx, q)
	if len(p2.Items) != 1 || p2.LastKey != nil || p2.Items[0]["PK"].(*types.AttributeValueMemberS).Value != "E#3" {
		t.Fatalf("page2: %v", p2)
	}
}

func TestMemoryConditions(t *testing.T) {
	num := func(v string) types.AttributeValue { return &types.AttributeValueMemberN{Value: v} }
	names := map[string]string{"#status": "status"}
	vals := Item{":p": s("published"), ":d": s("draft"), ":n": num("5"), ":o": s("u1")}
	cases := []struct {
		name     string
		cond     string
		missing  bool
		want     error // nil, ErrConditionFailed, or errAny
		wantAnyE bool
	}{
		{name: "eq true", cond: "status = :p"},
		{name: "eq false", cond: "status = :d", want: ErrConditionFailed},
		{name: "name placeholder", cond: "#status = :p"},
		{name: "number eq", cond: "cnt = :n"},
		{name: "type mismatch", cond: "status = :n", want: ErrConditionFailed},
		{name: "and both true", cond: "#status = :p AND owner = :o"},
		{name: "and one false", cond: "#status = :p AND owner = :d", want: ErrConditionFailed},
		{name: "and exists", cond: "#status = :p AND attribute_exists(PK)"},
		{name: "and not_exists false", cond: "#status = :p AND attribute_not_exists(owner)", want: ErrConditionFailed},
		{name: "missing item eq", cond: "status = :p", missing: true, want: ErrConditionFailed},
		{name: "unsupported", cond: "status <> :p", wantAnyE: true},
		{name: "undefined placeholder", cond: "status = :zz", wantAnyE: true},
		{name: "undefined name", cond: "#nope = :p", wantAnyE: true},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			m := NewMemory()
			ctx := context.Background()
			it := mk("a", "b", "status", "published", "owner", "u1")
			it["cnt"] = num("5.0")
			if !tc.missing {
				if err := m.PutItem(ctx, it, PutOptions{}); err != nil {
					t.Fatal(err)
				}
			}
			err := m.DeleteItem(ctx, "a", "b", DeleteOptions{Condition: tc.cond, Names: names, Values: vals})
			switch {
			case tc.wantAnyE:
				if err == nil || errors.Is(err, ErrConditionFailed) {
					t.Fatalf("want non-condition error, got %v", err)
				}
			case !errors.Is(err, tc.want) || (tc.want == nil && err != nil):
				t.Fatalf("want %v, got %v", tc.want, err)
			}
			_, gerr := m.GetItem(ctx, "a", "b")
			deleted := errors.Is(gerr, ErrNotFound)
			if tc.missing {
				return
			}
			if (err == nil) != deleted {
				t.Fatalf("err=%v but deleted=%v", err, deleted)
			}
		})
	}
}

func TestMemoryConditionOnPutAndUpdate(t *testing.T) {
	m := NewMemory()
	ctx := context.Background()
	_ = m.PutItem(ctx, mk("a", "b", "status", "draft"), PutOptions{})
	vals := Item{":p": s("published")}
	err := m.PutItem(ctx, mk("a", "b"), PutOptions{Condition: "status = :p", Values: vals})
	if !errors.Is(err, ErrConditionFailed) {
		t.Fatalf("put: %v", err)
	}
	_, err = m.UpdateItem(ctx, "a", "b", UpdateInput{Expression: "SET x = :p", Condition: "status = :p", Values: vals})
	if !errors.Is(err, ErrConditionFailed) {
		t.Fatalf("update: %v", err)
	}
}

func TestMemoryDeleteMissingUnconditional(t *testing.T) {
	if err := NewMemory().DeleteItem(context.Background(), "x", "y", DeleteOptions{}); err != nil {
		t.Fatal(err)
	}
}
