package cognito

import (
	"context"
	"errors"
	"testing"

	"github.com/aws/aws-sdk-go-v2/service/cognitoidentityprovider"
	"github.com/aws/aws-sdk-go-v2/service/cognitoidentityprovider/types"
)

type stubAPI struct {
	calls int
	in    *cognitoidentityprovider.AdminAddUserToGroupInput
	err   error
}

func (s *stubAPI) AdminAddUserToGroup(_ context.Context, in *cognitoidentityprovider.AdminAddUserToGroupInput, _ ...func(*cognitoidentityprovider.Options)) (*cognitoidentityprovider.AdminAddUserToGroupOutput, error) {
	s.calls++
	s.in = in
	return &cognitoidentityprovider.AdminAddUserToGroupOutput{}, s.err
}

func TestAddToCreatorSendsPoolUserGroup(t *testing.T) {
	s := &stubAPI{}
	if err := NewClientWithAPI(s, "pool-1").AddToCreator(context.Background(), "user-1"); err != nil {
		t.Fatal(err)
	}
	if s.calls != 1 || *s.in.UserPoolId != "pool-1" || *s.in.Username != "user-1" || *s.in.GroupName != "creator" {
		t.Fatalf("unexpected call: %d %+v", s.calls, s.in)
	}
}

func TestAddToCreatorUserNotFound(t *testing.T) {
	s := &stubAPI{err: &types.UserNotFoundException{}}
	err := NewClientWithAPI(s, "p").AddToCreator(context.Background(), "u")
	if !errors.Is(err, ErrUserNotFound) {
		t.Fatalf("got %v", err)
	}
}

func TestAddToCreatorOtherErrorWrapped(t *testing.T) {
	boom := errors.New("boom")
	s := &stubAPI{err: boom}
	err := NewClientWithAPI(s, "p").AddToCreator(context.Background(), "u")
	if !errors.Is(err, boom) || errors.Is(err, ErrUserNotFound) {
		t.Fatalf("got %v", err)
	}
}

func TestAddToCreatorFailsClosed(t *testing.T) {
	for _, tc := range []struct{ pool, user string }{{"", "u"}, {"p", ""}} {
		s := &stubAPI{}
		if err := NewClientWithAPI(s, tc.pool).AddToCreator(context.Background(), tc.user); err == nil {
			t.Fatalf("expected error for %+v", tc)
		}
		if s.calls != 0 {
			t.Fatalf("API called for %+v", tc)
		}
	}
}
