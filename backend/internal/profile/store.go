package profile

import (
	"context"
	"errors"

	"github.com/aws/aws-sdk-go-v2/service/dynamodb/types"

	"partyfinder/backend/internal/platform/ddb"
)

const skProfile = "PROFILE"

// store is the persistence the service needs.
type store interface {
	// Get returns the profile of sub or ddb.ErrNotFound.
	Get(ctx context.Context, sub string) (Profile, error)
	// PutIfAbsent stores p and returns ddb.ErrConditionFailed if the user
	// already has a profile.
	PutIfAbsent(ctx context.Context, p Profile) error
}

type ddbStore struct{ db ddb.Store }

func pk(sub string) string { return "USER#" + sub }

func str(it ddb.Item, name string) string {
	v, _ := it[name].(*types.AttributeValueMemberS)
	if v == nil {
		return ""
	}
	return v.Value
}

func (s ddbStore) Get(ctx context.Context, sub string) (Profile, error) {
	it, err := s.db.GetItem(ctx, pk(sub), skProfile)
	if err != nil {
		return Profile{}, err
	}
	return Profile{
		ID:        sub,
		FirstName: str(it, "firstName"),
		LastName:  str(it, "lastName"),
		CreatedAt: str(it, "createdAt"),
		UpdatedAt: str(it, "updatedAt"),
	}, nil
}

func (s ddbStore) PutIfAbsent(ctx context.Context, p Profile) error {
	if p.ID == "" {
		return errors.New("profile: empty id")
	}
	item := ddb.Item{
		ddb.AttrPK:  &types.AttributeValueMemberS{Value: pk(p.ID)},
		ddb.AttrSK:  &types.AttributeValueMemberS{Value: skProfile},
		"firstName": &types.AttributeValueMemberS{Value: p.FirstName},
		"lastName":  &types.AttributeValueMemberS{Value: p.LastName},
		"createdAt": &types.AttributeValueMemberS{Value: p.CreatedAt},
		"updatedAt": &types.AttributeValueMemberS{Value: p.UpdatedAt},
	}
	return s.db.PutItem(ctx, item, ddb.PutOptions{Condition: "attribute_not_exists(PK)"})
}
