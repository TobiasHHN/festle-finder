package ddb

import (
	"context"
	"errors"
	"fmt"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"

	"github.com/aws/aws-sdk-go-v2/service/dynamodb/types"
)

// Memory is an in-memory Store for tests. It is safe for concurrent use.
//
// Supported subset: conditions "attribute_exists(x)", "attribute_not_exists(x)"
// and "attr = :val" (string/number/bool equality; attr may be a #name
// placeholder), combined with " AND "; update expressions with SET
// "attr = :val" and REMOVE "attr" clauses; queries on the base table and on
// indexes whose key attributes are <INDEX>PK / <INDEX>SK (e.g. GSI1PK).
// Items missing an index key attribute are not part of that index.
// Anything else returns an error.
type Memory struct {
	mu    sync.RWMutex
	items map[string]Item
}

var _ Store = (*Memory)(nil)

// NewMemory returns an empty in-memory store.
func NewMemory() *Memory {
	return &Memory{items: map[string]Item{}}
}

func mkey(pk, sk string) string { return pk + "\x00" + sk }

func cloneItem(it Item) Item {
	if it == nil {
		return nil
	}
	out := make(Item, len(it))
	for k, v := range it {
		out[k] = v
	}
	return out
}

func strAttr(it Item, name string) (string, bool) {
	v, ok := it[name].(*types.AttributeValueMemberS)
	if !ok {
		return "", false
	}
	return v.Value, true
}

func itemKey(it Item) (string, string, error) {
	pk, ok1 := strAttr(it, AttrPK)
	sk, ok2 := strAttr(it, AttrSK)
	if !ok1 || !ok2 {
		return "", "", errors.New("ddb: item must have string PK and SK")
	}
	return pk, sk, nil
}

var (
	existsRe    = regexp.MustCompile(`^\s*(attribute_exists|attribute_not_exists)\(\s*([#\w]+)\s*\)\s*$`)
	setItemRe   = regexp.MustCompile(`^\s*([#\w]+)\s*=\s*(:\w+)\s*$`)
	clauseSplit = regexp.MustCompile(`(?i)\b(SET|REMOVE)\b`)
)

func resolveName(n string, names map[string]string) (string, error) {
	if strings.HasPrefix(n, "#") {
		r, ok := names[n]
		if !ok {
			return "", fmt.Errorf("ddb: undefined name placeholder %s", n)
		}
		return r, nil
	}
	return n, nil
}

// checkCondition evaluates cond against the existing item (nil if absent).
// Clauses are joined by " AND ".
func checkCondition(cond string, names map[string]string, values Item, existing Item) error {
	if strings.TrimSpace(cond) == "" {
		return nil
	}
	for _, clause := range strings.Split(cond, " AND ") {
		ok, err := evalClause(clause, names, values, existing)
		if err != nil {
			return err
		}
		if !ok {
			return ErrConditionFailed
		}
	}
	return nil
}

func evalClause(clause string, names map[string]string, values Item, existing Item) (bool, error) {
	if m := existsRe.FindStringSubmatch(clause); m != nil {
		attr, err := resolveName(m[2], names)
		if err != nil {
			return false, err
		}
		_, has := existing[attr]
		return (m[1] == "attribute_exists") == has, nil
	}
	if m := setItemRe.FindStringSubmatch(clause); m != nil {
		attr, err := resolveName(m[1], names)
		if err != nil {
			return false, err
		}
		want, ok := values[m[2]]
		if !ok {
			return false, fmt.Errorf("ddb: undefined value placeholder %s", m[2])
		}
		got, has := existing[attr]
		if !has {
			return false, nil
		}
		return attrEqual(got, want), nil
	}
	return false, fmt.Errorf("ddb: memory store does not support condition %q", clause)
}

func attrEqual(a, b types.AttributeValue) bool {
	switch x := a.(type) {
	case *types.AttributeValueMemberS:
		y, ok := b.(*types.AttributeValueMemberS)
		return ok && x.Value == y.Value
	case *types.AttributeValueMemberN:
		y, ok := b.(*types.AttributeValueMemberN)
		if !ok {
			return false
		}
		if x.Value == y.Value {
			return true
		}
		fx, ex := strconv.ParseFloat(x.Value, 64)
		fy, ey := strconv.ParseFloat(y.Value, 64)
		return ex == nil && ey == nil && fx == fy
	case *types.AttributeValueMemberBOOL:
		y, ok := b.(*types.AttributeValueMemberBOOL)
		return ok && x.Value == y.Value
	}
	return false
}

// GetItem implements Store.
func (m *Memory) GetItem(_ context.Context, pk, sk string) (Item, error) {
	m.mu.RLock()
	defer m.mu.RUnlock()
	it, ok := m.items[mkey(pk, sk)]
	if !ok {
		return nil, ErrNotFound
	}
	return cloneItem(it), nil
}

// PutItem implements Store.
func (m *Memory) PutItem(_ context.Context, item Item, opts PutOptions) error {
	pk, sk, err := itemKey(item)
	if err != nil {
		return err
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	if err := checkCondition(opts.Condition, opts.Names, opts.Values, m.items[mkey(pk, sk)]); err != nil {
		return err
	}
	m.items[mkey(pk, sk)] = cloneItem(item)
	return nil
}

// UpdateItem implements Store. Like DynamoDB it creates the item if missing.
func (m *Memory) UpdateItem(_ context.Context, pk, sk string, in UpdateInput) (Item, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	existing := m.items[mkey(pk, sk)]
	if err := checkCondition(in.Condition, in.Names, in.Values, existing); err != nil {
		return nil, err
	}
	next := cloneItem(existing)
	if next == nil {
		next = key(pk, sk)
	}
	parts := clauseSplit.Split(in.Expression, -1)
	kinds := clauseSplit.FindAllString(in.Expression, -1)
	if strings.TrimSpace(parts[0]) != "" || len(kinds) == 0 {
		return nil, fmt.Errorf("ddb: memory store does not support update %q", in.Expression)
	}
	for i, kind := range kinds {
		body := parts[i+1]
		for _, assign := range strings.Split(body, ",") {
			if strings.EqualFold(kind, "SET") {
				mm := setItemRe.FindStringSubmatch(assign)
				if mm == nil {
					return nil, fmt.Errorf("ddb: memory store does not support SET %q", assign)
				}
				attr, err := resolveName(mm[1], in.Names)
				if err != nil {
					return nil, err
				}
				val, ok := in.Values[mm[2]]
				if !ok {
					return nil, fmt.Errorf("ddb: undefined value placeholder %s", mm[2])
				}
				if attr == AttrPK || attr == AttrSK {
					return nil, errors.New("ddb: cannot update key attribute")
				}
				next[attr] = val
			} else {
				attr, err := resolveName(strings.TrimSpace(assign), in.Names)
				if err != nil {
					return nil, err
				}
				if attr == AttrPK || attr == AttrSK {
					return nil, errors.New("ddb: cannot remove key attribute")
				}
				delete(next, attr)
			}
		}
	}
	m.items[mkey(pk, sk)] = next
	return cloneItem(next), nil
}

// DeleteItem implements Store.
func (m *Memory) DeleteItem(_ context.Context, pk, sk string, opts DeleteOptions) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	if err := checkCondition(opts.Condition, opts.Names, opts.Values, m.items[mkey(pk, sk)]); err != nil {
		return err
	}
	delete(m.items, mkey(pk, sk))
	return nil
}

// cmpSortable orders two index entries by (sort key, PK, SK).
type entry struct {
	sk   string
	item Item
	pk0  string // base PK
	sk0  string // base SK
}

func (a entry) less(b entry) bool {
	if a.sk != b.sk {
		return a.sk < b.sk
	}
	if a.pk0 != b.pk0 {
		return a.pk0 < b.pk0
	}
	return a.sk0 < b.sk0
}

func matchSort(s *SortCondition, sk string) (bool, error) {
	switch s.Op {
	case SortEq:
		return sk == s.Value, nil
	case SortBeginsWith:
		return strings.HasPrefix(sk, s.Value), nil
	case SortBetween:
		return sk >= s.Value && sk <= s.Value2, nil
	}
	return false, fmt.Errorf("ddb: unknown sort op %d", s.Op)
}

// Query implements Store.
func (m *Memory) Query(_ context.Context, in QueryInput) (QueryOutput, error) {
	if in.Key.PKName == "" {
		return QueryOutput{}, errors.New("ddb: PKName required")
	}
	if in.Key.Sort != nil && in.Key.SKName == "" {
		return QueryOutput{}, errors.New("ddb: SKName required with sort condition")
	}
	skName := in.Key.SKName
	if in.Key.Sort == nil && skName == "" {
		skName = AttrSK
		if in.Index != "" {
			skName = in.Index + "SK"
		}
	}

	m.mu.RLock()
	defer m.mu.RUnlock()

	var entries []entry
	for _, it := range m.items {
		if v, ok := strAttr(it, in.Key.PKName); !ok || v != in.Key.PKValue {
			continue
		}
		sk, ok := strAttr(it, skName)
		if !ok {
			continue
		}
		if in.Key.Sort != nil {
			match, err := matchSort(in.Key.Sort, sk)
			if err != nil {
				return QueryOutput{}, err
			}
			if !match {
				continue
			}
		}
		pk0, _ := strAttr(it, AttrPK)
		sk0, _ := strAttr(it, AttrSK)
		entries = append(entries, entry{sk: sk, item: it, pk0: pk0, sk0: sk0})
	}
	sort.Slice(entries, func(i, j int) bool {
		if in.ScanForward {
			return entries[i].less(entries[j])
		}
		return entries[j].less(entries[i])
	})

	if len(in.StartKey) > 0 {
		spk, _ := strAttr(in.StartKey, AttrPK)
		ssk, _ := strAttr(in.StartKey, AttrSK)
		ssort, _ := strAttr(in.StartKey, skName)
		start := entry{sk: ssort, pk0: spk, sk0: ssk}
		idx := sort.Search(len(entries), func(i int) bool {
			if in.ScanForward {
				return start.less(entries[i])
			}
			return entries[i].less(start)
		})
		entries = entries[idx:]
	}

	var out QueryOutput
	more := false
	if in.Limit > 0 && int(in.Limit) < len(entries) {
		entries = entries[:in.Limit]
		more = true
	}
	for _, e := range entries {
		out.Items = append(out.Items, cloneItem(e.item))
	}
	if more {
		last := entries[len(entries)-1].item
		lk := Item{AttrPK: last[AttrPK], AttrSK: last[AttrSK]}
		if in.Index != "" {
			lk[in.Key.PKName] = last[in.Key.PKName]
			lk[skName] = last[skName]
		}
		out.LastKey = lk
	}
	return out, nil
}
