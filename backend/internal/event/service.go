package event

import (
	"context"
	crand "crypto/rand"
	"errors"
	"sync"
	"time"

	"github.com/aws/aws-sdk-go-v2/feature/dynamodb/attributevalue"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb/types"
	"github.com/oklog/ulid/v2"

	"partyfinder/backend/internal/platform/apierr"
	"partyfinder/backend/internal/platform/ddb"
	"partyfinder/backend/internal/platform/geo"
)

var (
	// ErrNotFound: the event does not exist, was deleted, or changed concurrently.
	ErrNotFound = errors.New("event not found")
	// ErrForbidden: the caller does not own the event.
	ErrForbidden = errors.New("event not owned by caller")
)

const (
	skMeta       = "META"
	geoPrecision = 4
	defaultLimit = 20
	ownerCond    = "organizerId = :sub AND #status = :published"
)

// Service implements the organizer-side event operations.
type Service struct {
	db    ddb.Store
	now   func() time.Time
	newID func() string
	// deleter removes orphaned image objects; nil means no-op.
	deleter ImageDeleter
	// readCap bounds the items read per geohash cell in one search.
	readCap int
}

// NewService returns a Service. now and newID may be nil (defaults: time.Now,
// ULID with monotonic entropy).
func NewService(db ddb.Store, now func() time.Time, newID func() string) *Service {
	if now == nil {
		now = time.Now
	}
	if newID == nil {
		newID = defaultIDGen()
	}
	return &Service{db: db, now: now, newID: newID, readCap: defaultReadCap}
}

func defaultIDGen() func() string {
	var mu sync.Mutex
	entropy := ulid.Monotonic(crand.Reader, 0)
	return func() string {
		mu.Lock()
		defer mu.Unlock()
		return ulid.MustNew(ulid.Timestamp(time.Now()), entropy).String()
	}
}

func eventPK(id string) string { return "EVENT#" + id }
func orgPK(sub string) string  { return "ORG#" + sub }

func str(s string) *types.AttributeValueMemberS { return &types.AttributeValueMemberS{Value: s} }

// toItem marshals e and adds the key attributes.
func toItem(e Event) (ddb.Item, error) {
	it, err := attributevalue.MarshalMap(e)
	if err != nil {
		return nil, err
	}
	it["PK"] = str(eventPK(e.ID))
	it["SK"] = str(skMeta)
	it["GSI1PK"] = str("GEO#" + geo.Encode(e.Location.Lat, e.Location.Lng, geoPrecision))
	it["GSI1SK"] = str(e.StartsAt + "#" + e.ID)
	it["GSI2PK"] = str(orgPK(e.OrganizerID))
	it["GSI2SK"] = str(e.StartsAt + "#" + e.ID)
	return it, nil
}

// fromItem unmarshals an item; key attributes never reach Event.
func fromItem(it ddb.Item) (Event, error) {
	var e Event
	if err := attributevalue.UnmarshalMap(it, &e); err != nil {
		return Event{}, err
	}
	if e.Prices == nil {
		e.Prices = []Price{}
	}
	if e.Menu == nil {
		e.Menu = []MenuItem{}
	}
	if e.ImageKeys == nil {
		e.ImageKeys = []string{}
	}
	return e, nil
}

func amount(p *int64) int64 {
	if p == nil {
		return 0
	}
	return *p
}

// apply copies the validated client fields into e (full replacement).
func apply(e *Event, in Input) {
	e.Title = in.Title
	e.Description = in.Description
	e.Type = in.Type
	e.StartsAt = in.StartsAt
	e.EndsAt = in.EndsAt
	e.Address = in.Address
	e.Location = Location{}
	if in.Location.Lat != nil {
		e.Location.Lat = *in.Location.Lat
	}
	if in.Location.Lng != nil {
		e.Location.Lng = *in.Location.Lng
	}
	e.Prices = []Price{}
	for _, p := range in.Prices {
		e.Prices = append(e.Prices, Price{Label: p.Label, Amount: amount(p.Amount), Currency: p.Currency})
	}
	e.Menu = []MenuItem{}
	for _, m := range in.Menu {
		mi := MenuItem{Name: m.Name}
		if m.Price != nil {
			mi.Price = &Money{Amount: amount(m.Price.Amount), Currency: m.Price.Currency}
		}
		e.Menu = append(e.Menu, mi)
	}
}

func validationErr(err error) error {
	var ae *apierr.Error
	if errors.As(err, &ae) {
		return ae
	}
	return apierr.Validation(err.Error())
}

// Create stores a new published event owned by sub.
func (s *Service) Create(ctx context.Context, sub string, in Input) (Event, error) {
	now := s.now().UTC()
	in, err := Validate(in, now, true)
	if err != nil {
		return Event{}, validationErr(err)
	}
	ts := now.Format(TimeLayout)
	e := Event{
		ID:          s.newID(),
		OrganizerID: sub,
		Status:      StatusPublished,
		ImageKeys:   []string{},
		CreatedAt:   ts,
		UpdatedAt:   ts,
	}
	apply(&e, in)
	it, err := toItem(e)
	if err != nil {
		return Event{}, err
	}
	if err := s.db.PutItem(ctx, it, ddb.PutOptions{Condition: "attribute_not_exists(PK)"}); err != nil {
		return Event{}, err
	}
	return e, nil
}

// loadOwned reads the event and checks existence, status and ownership.
func (s *Service) loadOwned(ctx context.Context, sub, id string) (Event, error) {
	it, err := s.db.GetItem(ctx, eventPK(id), skMeta)
	if errors.Is(err, ddb.ErrNotFound) {
		return Event{}, ErrNotFound
	}
	if err != nil {
		return Event{}, err
	}
	e, err := fromItem(it)
	if err != nil {
		return Event{}, err
	}
	if e.Status != StatusPublished {
		return Event{}, ErrNotFound
	}
	if e.OrganizerID != sub {
		return Event{}, ErrForbidden
	}
	return e, nil
}

// GetPublic returns a published event by id for anonymous detail views.
// One GetItem; no owner check and no time filter. Missing and non-published
// (soft-deleted) events are both ErrNotFound.
func (s *Service) GetPublic(ctx context.Context, id string) (Event, error) {
	it, err := s.db.GetItem(ctx, eventPK(id), skMeta)
	if errors.Is(err, ddb.ErrNotFound) {
		return Event{}, ErrNotFound
	}
	if err != nil {
		return Event{}, err
	}
	e, err := fromItem(it)
	if err != nil {
		return Event{}, err
	}
	if e.Status != StatusPublished {
		return Event{}, ErrNotFound
	}
	return e, nil
}

func ownerValues(sub string) ddb.Item {
	return ddb.Item{":sub": str(sub), ":published": str(StatusPublished)}
}

// Replace overwrites all client fields of an event owned by sub.
func (s *Service) Replace(ctx context.Context, sub, id string, in Input) (Event, error) {
	now := s.now().UTC()
	imageKeys := in.ImageKeys
	in, err := Validate(in, now, false)
	if err != nil {
		return Event{}, validationErr(err)
	}
	if imageKeys != nil {
		if err := ValidateImageKeys(*imageKeys, sub); err != nil {
			return Event{}, validationErr(err)
		}
	}
	e, err := s.loadOwned(ctx, sub, id)
	if err != nil {
		return Event{}, err
	}
	oldKeys := e.ImageKeys
	apply(&e, in)
	if imageKeys != nil {
		e.ImageKeys = append([]string{}, *imageKeys...)
	}
	e.UpdatedAt = now.Format(TimeLayout)
	it, err := toItem(e)
	if err != nil {
		return Event{}, err
	}
	err = s.db.PutItem(ctx, it, ddb.PutOptions{
		Condition: ownerCond,
		Names:     map[string]string{"#status": "status"},
		Values:    ownerValues(sub),
	})
	if errors.Is(err, ddb.ErrConditionFailed) {
		return Event{}, ErrNotFound
	}
	if err != nil {
		return Event{}, err
	}
	s.deleteImages(ctx, sub, id, removedKeys(oldKeys, e.ImageKeys))
	return e, nil
}

// Delete hard-deletes an event owned by sub.
func (s *Service) Delete(ctx context.Context, sub, id string) error {
	e, err := s.loadOwned(ctx, sub, id)
	if err != nil {
		return err
	}
	err = s.db.DeleteItem(ctx, eventPK(id), skMeta, ddb.DeleteOptions{
		Condition: ownerCond,
		Names:     map[string]string{"#status": "status"},
		Values:    ownerValues(sub),
	})
	if errors.Is(err, ddb.ErrConditionFailed) {
		return ErrNotFound
	}
	if err != nil {
		return err
	}
	s.deleteImages(ctx, sub, id, e.ImageKeys)
	return nil
}

// ListMine returns one page of sub's events (all statuses), ascending by startsAt.
func (s *Service) ListMine(ctx context.Context, sub string, limit int, cursor string) ([]Event, *string, error) {
	if limit <= 0 {
		limit = defaultLimit
	}
	var start ddb.Item
	if cursor != "" {
		var err error
		if start, err = decodeCursor(cursor, sub); err != nil {
			return nil, nil, err
		}
	}
	out, err := s.db.Query(ctx, ddb.QueryInput{
		Index:       "GSI2",
		Key:         ddb.KeyCondition{PKName: "GSI2PK", PKValue: orgPK(sub), SKName: "GSI2SK"},
		Limit:       int32(limit),
		StartKey:    start,
		ScanForward: true,
	})
	if err != nil {
		return nil, nil, err
	}
	events := make([]Event, 0, len(out.Items))
	for _, it := range out.Items {
		e, err := fromItem(it)
		if err != nil {
			return nil, nil, err
		}
		events = append(events, e)
	}
	var next *string
	if out.LastKey != nil {
		c, err := encodeCursor(out.LastKey)
		if err != nil {
			return nil, nil, err
		}
		next = &c
	}
	return events, next, nil
}
