// Package cognito wraps the Cognito Identity Provider admin calls the API needs.
package cognito

import (
	"context"
	"errors"
	"fmt"

	awsconfig "github.com/aws/aws-sdk-go-v2/config"
	"github.com/aws/aws-sdk-go-v2/service/cognitoidentityprovider"
	"github.com/aws/aws-sdk-go-v2/service/cognitoidentityprovider/types"
)

// CreatorGroup is the Cognito group that grants the organizer role.
const CreatorGroup = "creator"

// ErrUserNotFound is returned when the Cognito user does not exist.
var ErrUserNotFound = errors.New("cognito: user not found")

// API is the subset of the SDK Cognito client used by Client; it exists so
// tests can substitute a fake.
type API interface {
	AdminAddUserToGroup(ctx context.Context, in *cognitoidentityprovider.AdminAddUserToGroupInput, opts ...func(*cognitoidentityprovider.Options)) (*cognitoidentityprovider.AdminAddUserToGroupOutput, error)
}

// Client adds users to Cognito groups in one user pool.
type Client struct {
	api        API
	userPoolID string
}

// NewClient creates a Client backed by the real Cognito API. region may be
// empty to use the default resolution chain. No network call is made.
func NewClient(ctx context.Context, region, userPoolID string) (*Client, error) {
	var loadOpts []func(*awsconfig.LoadOptions) error
	if region != "" {
		loadOpts = append(loadOpts, awsconfig.WithRegion(region))
	}
	cfg, err := awsconfig.LoadDefaultConfig(ctx, loadOpts...)
	if err != nil {
		return nil, fmt.Errorf("cognito: load aws config: %w", err)
	}
	return NewClientWithAPI(cognitoidentityprovider.NewFromConfig(cfg), userPoolID), nil
}

// NewClientWithAPI wraps an existing API implementation (used by tests).
func NewClientWithAPI(api API, userPoolID string) *Client {
	return &Client{api: api, userPoolID: userPoolID}
}

// AddToCreator adds the user to the creator group. It fails closed on an
// empty pool ID or username without calling Cognito.
func (c *Client) AddToCreator(ctx context.Context, username string) error {
	if c.userPoolID == "" {
		return errors.New("cognito: user pool id is not configured")
	}
	if username == "" {
		return errors.New("cognito: username is required")
	}
	_, err := c.api.AdminAddUserToGroup(ctx, &cognitoidentityprovider.AdminAddUserToGroupInput{
		UserPoolId: &c.userPoolID,
		Username:   &username,
		GroupName:  strPtr(CreatorGroup),
	})
	if err != nil {
		var nf *types.UserNotFoundException
		if errors.As(err, &nf) {
			return ErrUserNotFound
		}
		return fmt.Errorf("cognito: add to group: %w", err)
	}
	return nil
}

func strPtr(s string) *string { return &s }
