package event

import (
	"context"
	"sort"
	"strings"
	"sync"

	"github.com/aws/aws-sdk-go-v2/service/dynamodb/types"

	"partyfinder/backend/internal/platform/apierr"
	"partyfinder/backend/internal/platform/ddb"
	"partyfinder/backend/internal/platform/geo"
)

const (
	maxSearchCells = 64
	defaultReadCap = 200
	searchPageSize = 100
	openEnd        = "9999-12-31T23:59:59Z"
)

type searchMatch struct {
	sk   string
	ev   Event
	dist float64
}

type cellResult struct {
	matches   []searchMatch
	frontier  string // last GSI1SK read
	truncated bool   // read cap hit, rest of the cell unread
	more      bool   // stopped at limit+1 matches
}

func searchSK(it ddb.Item) string {
	if v, ok := it["GSI1SK"].(*types.AttributeValueMemberS); ok {
		return v.Value
	}
	return ""
}

func (p searchParams) typeOK(t string) bool {
	if len(p.types) == 0 {
		return true
	}
	for _, x := range p.types {
		if x == t {
			return true
		}
	}
	return false
}

// Search returns one page of published events near p, ordered by
// (startsAt, id). lastSK is the GSI1SK of the last item of the previous page
// ("" for the first page).
func (s *Service) Search(ctx context.Context, p searchParams, lastSK string) ([]PublicEvent, *string, error) {
	cells := geo.CoverCells(p.lat, p.lng, p.radiusKm, geoPrecision)
	if len(cells) > maxSearchCells {
		return nil, nil, apierr.Validation("radiusKm: search area too large")
	}
	lo := p.from
	if lastSK != "" && lastSK+" " > lo {
		lo = lastSK + " "
	}
	to := p.to
	if to == "" {
		to = openEnd
	}
	hi := to + "~"
	if lo > hi {
		return []PublicEvent{}, nil, nil
	}

	readCap := s.readCap
	if readCap <= 0 {
		readCap = defaultReadCap
	}

	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	results := make([]cellResult, len(cells))
	var wg sync.WaitGroup
	var once sync.Once
	var firstErr error
	for i, cell := range cells {
		wg.Add(1)
		go func(i int, cell string) {
			defer wg.Done()
			r, err := s.searchCell(ctx, p, cell, lo, hi, lastSK, readCap)
			if err != nil {
				once.Do(func() { firstErr = err; cancel() })
				return
			}
			results[i] = r
		}(i, cell)
	}
	wg.Wait()
	if firstErr != nil {
		return nil, nil, firstErr
	}

	var all []searchMatch
	anyMore, anyTrunc := false, false
	minFrontier := ""
	for _, r := range results {
		all = append(all, r.matches...)
		anyMore = anyMore || r.more
		if r.truncated {
			if !anyTrunc || r.frontier < minFrontier {
				minFrontier = r.frontier
			}
			anyTrunc = true
		}
	}
	sort.Slice(all, func(i, j int) bool { return all[i].sk < all[j].sk })
	if anyTrunc {
		kept := all[:0]
		for _, m := range all {
			if m.sk <= minFrontier {
				kept = append(kept, m)
			}
		}
		all = kept
	}

	more := len(all) > p.limit
	if more {
		all = all[:p.limit]
	}
	items := make([]PublicEvent, 0, len(all))
	for _, m := range all {
		items = append(items, toPublic(m.ev, m.dist))
	}

	var next *string
	switch {
	case len(all) > 0 && (more || anyMore || anyTrunc):
		c := encodeSearchCursor(all[len(all)-1].sk, searchHash(p))
		next = &c
	case len(all) == 0 && anyTrunc:
		c := encodeSearchCursor(minFrontier, searchHash(p))
		next = &c
	}
	return items, next, nil
}

func (s *Service) searchCell(ctx context.Context, p searchParams, cell, lo, hi, lastSK string, readCap int) (cellResult, error) {
	var r cellResult
	var start ddb.Item
	read := 0
	for {
		limit := searchPageSize
		if left := readCap - read; left < limit {
			limit = left
		}
		out, err := s.db.Query(ctx, ddb.QueryInput{
			Index: "GSI1",
			Key: ddb.KeyCondition{
				PKName: "GSI1PK", PKValue: "GEO#" + cell, SKName: "GSI1SK",
				Sort: &ddb.SortCondition{Op: ddb.SortBetween, Value: lo, Value2: hi},
			},
			Limit:       int32(limit),
			StartKey:    start,
			ScanForward: true,
		})
		if err != nil {
			return r, err
		}
		for _, it := range out.Items {
			read++
			e, err := fromItem(it)
			if err != nil {
				return r, err
			}
			sk := searchSK(it)
			if sk == "" {
				sk = e.StartsAt + "#" + e.ID
			}
			r.frontier = sk
			if lastSK != "" && sk <= lastSK {
				continue
			}
			d := geo.HaversineKm(p.lat, p.lng, e.Location.Lat, e.Location.Lng)
			if d > p.radiusKm || !p.typeOK(e.Type) {
				continue
			}
			if p.city != "" && !strings.EqualFold(strings.TrimSpace(e.Address.City), p.city) {
				continue
			}
			r.matches = append(r.matches, searchMatch{sk: sk, ev: e, dist: d})
			if len(r.matches) >= p.limit+1 {
				r.more = true
				return r, nil
			}
		}
		if out.LastKey == nil {
			return r, nil
		}
		if read >= readCap {
			r.truncated = true
			return r, nil
		}
		start = out.LastKey
	}
}
