package orgreq

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/aws/aws-sdk-go-v2/feature/dynamodb/attributevalue"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb/types"

	"partyfinder/backend/internal/platform/apierr"
	"partyfinder/backend/internal/platform/ddb"
)

const (
	skOrgReq     = "ORGREQ"
	defaultLimit = 20
)

var (
	// ErrNotFound: no organizer request exists for the user.
	ErrNotFound = errors.New("orgreq: not found")
	// ErrPending: the user already has a pending request.
	ErrPending = errors.New("orgreq: request already pending")
	// ErrAlreadyApproved: the user is already an approved organizer.
	ErrAlreadyApproved = errors.New("orgreq: already approved")
	// ErrNotPending: the request is not (or no longer) pending.
	ErrNotPending = errors.New("orgreq: request not pending")
)

// GroupAdder adds a Cognito user to the creator group.
type GroupAdder interface {
	AddToCreator(ctx context.Context, username string) error
}

// Service implements the organizer-request use cases.
type Service struct {
	store  ddb.Store
	groups GroupAdder
	now    func() time.Time
}

// NewService builds a Service. A nil now defaults to time.Now.
func NewService(store ddb.Store, groups GroupAdder, now func() time.Time) *Service {
	if now == nil {
		now = time.Now
	}
	return &Service{store: store, groups: groups, now: now}
}

func userPK(sub string) string      { return "USER#" + sub }
func statusPK(status string) string { return "ORGREQ#" + status }

func (s *Service) stamp() string { return s.now().UTC().Format(TimeLayout) }

func str(v string) types.AttributeValue { return &types.AttributeValueMemberS{Value: v} }

func (s *Service) newItem(sub string, in Input) (ddb.Item, error) {
	ts := s.stamp()
	r := Request{
		UserID: sub, DisplayName: in.DisplayName, Contact: in.Contact, Note: in.Note,
		Status: StatusPending, CreatedAt: ts, UpdatedAt: ts,
	}
	item, err := attributevalue.MarshalMap(r)
	if err != nil {
		return nil, fmt.Errorf("orgreq: marshal: %w", err)
	}
	item["PK"] = str(userPK(sub))
	item["SK"] = str(skOrgReq)
	item["GSI2PK"] = str(statusPK(StatusPending))
	item["GSI2SK"] = str(ts)
	return item, nil
}

func toRequest(item ddb.Item) (Request, error) {
	var r Request
	if err := attributevalue.UnmarshalMap(item, &r); err != nil {
		return Request{}, fmt.Errorf("orgreq: unmarshal: %w", err)
	}
	return r, nil
}

func (s *Service) get(ctx context.Context, sub string) (Request, error) {
	item, err := s.store.GetItem(ctx, userPK(sub), skOrgReq)
	if errors.Is(err, ddb.ErrNotFound) {
		return Request{}, ErrNotFound
	}
	if err != nil {
		return Request{}, fmt.Errorf("orgreq: get: %w", err)
	}
	return toRequest(item)
}

// existingErr maps a stored status to the matching conflict error, or nil for
// rejected.
func existingErr(status string) error {
	switch status {
	case StatusApproved:
		return ErrAlreadyApproved
	case StatusRejected:
		return nil
	}
	return ErrPending
}

// Create files a new pending request for sub. A rejected request may be
// replaced by a fresh one; pending and approved ones cannot.
func (s *Service) Create(ctx context.Context, sub string, in Input) (Request, error) {
	in, err := Validate(in)
	if err != nil {
		return Request{}, err
	}
	for attempt := 0; attempt < 2; attempt++ {
		item, err := s.newItem(sub, in)
		if err != nil {
			return Request{}, err
		}
		err = s.store.PutItem(ctx, item, ddb.PutOptions{Condition: "attribute_not_exists(PK)"})
		if err == nil {
			return toRequest(item)
		}
		if !errors.Is(err, ddb.ErrConditionFailed) {
			return Request{}, fmt.Errorf("orgreq: put: %w", err)
		}
		cur, err := s.get(ctx, sub)
		if errors.Is(err, ErrNotFound) {
			continue // deleted concurrently, retry the first put
		}
		if err != nil {
			return Request{}, err
		}
		if e := existingErr(cur.Status); e != nil {
			return Request{}, e
		}
		return s.replaceRejected(ctx, sub, in)
	}
	return Request{}, ErrPending
}

func (s *Service) replaceRejected(ctx context.Context, sub string, in Input) (Request, error) {
	item, err := s.newItem(sub, in)
	if err != nil {
		return Request{}, err
	}
	err = s.store.PutItem(ctx, item, ddb.PutOptions{
		Condition: "#status = :rejected",
		Names:     map[string]string{"#status": "status"},
		Values:    ddb.Item{":rejected": str(StatusRejected)},
	})
	if err == nil {
		return toRequest(item)
	}
	if !errors.Is(err, ddb.ErrConditionFailed) {
		return Request{}, fmt.Errorf("orgreq: put: %w", err)
	}
	cur, err := s.get(ctx, sub)
	if err != nil && !errors.Is(err, ErrNotFound) {
		return Request{}, err
	}
	if err == nil {
		if e := existingErr(cur.Status); e != nil {
			return Request{}, e
		}
	}
	return Request{}, ErrPending
}

// GetMine returns the caller's own request or ErrNotFound.
func (s *Service) GetMine(ctx context.Context, sub string) (Request, error) {
	return s.get(ctx, sub)
}

// List returns one page of requests with the given status, oldest first.
func (s *Service) List(ctx context.Context, status string, limit int, cursor string) ([]Request, *string, error) {
	if !ValidStatus(status) {
		return nil, nil, apierr.Validation("status: invalid")
	}
	if limit <= 0 {
		limit = defaultLimit
	}
	in := ddb.QueryInput{
		Index:       "GSI2",
		Key:         ddb.KeyCondition{PKName: "GSI2PK", PKValue: statusPK(status)},
		Limit:       int32(limit),
		ScanForward: true,
	}
	if cursor != "" {
		start, err := decodeCursor(cursor, status)
		if err != nil {
			return nil, nil, err
		}
		in.StartKey = start
	}
	out, err := s.store.Query(ctx, in)
	if err != nil {
		return nil, nil, fmt.Errorf("orgreq: query: %w", err)
	}
	items := make([]Request, 0, len(out.Items))
	for _, it := range out.Items {
		r, err := toRequest(it)
		if err != nil {
			return nil, nil, err
		}
		items = append(items, r)
	}
	var next *string
	if len(out.LastKey) > 0 {
		c, err := encodeCursor(out.LastKey)
		if err != nil {
			return nil, nil, err
		}
		next = &c
	}
	return items, next, nil
}

// Approve marks a pending request approved after adding the user to the
// creator group. Cognito is called first so a failure leaves the request
// pending and the admin can retry.
func (s *Service) Approve(ctx context.Context, adminSub, userID string) (Request, error) {
	return s.decide(ctx, adminSub, userID, StatusApproved)
}

// Reject marks a pending request rejected.
func (s *Service) Reject(ctx context.Context, adminSub, userID string) (Request, error) {
	return s.decide(ctx, adminSub, userID, StatusRejected)
}

func (s *Service) decide(ctx context.Context, adminSub, userID, status string) (Request, error) {
	cur, err := s.get(ctx, userID)
	if err != nil {
		return Request{}, err
	}
	if cur.Status != StatusPending {
		return Request{}, ErrNotPending
	}
	if status == StatusApproved {
		if err := s.groups.AddToCreator(ctx, userID); err != nil {
			return Request{}, fmt.Errorf("orgreq: add to creator group: %w", err)
		}
	}
	ts := s.stamp()
	item, err := s.store.UpdateItem(ctx, userPK(userID), skOrgReq, ddb.UpdateInput{
		Expression: "SET #status = :s, decidedBy = :by, decidedAt = :t, updatedAt = :t, GSI2PK = :g",
		Condition:  "#status = :pending",
		Names:      map[string]string{"#status": "status"},
		Values: ddb.Item{
			":s":       str(status),
			":by":      str(adminSub),
			":t":       str(ts),
			":g":       str(statusPK(status)),
			":pending": str(StatusPending),
		},
	})
	if errors.Is(err, ddb.ErrConditionFailed) {
		return Request{}, ErrNotPending
	}
	if err != nil {
		return Request{}, fmt.Errorf("orgreq: update: %w", err)
	}
	return toRequest(item)
}
