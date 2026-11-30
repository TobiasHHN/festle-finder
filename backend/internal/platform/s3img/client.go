// Package s3img wraps the S3 calls the API needs for event images.
package s3img

import (
	"context"
	"errors"
	"fmt"

	"github.com/aws/aws-sdk-go-v2/aws"
	awsconfig "github.com/aws/aws-sdk-go-v2/config"
	"github.com/aws/aws-sdk-go-v2/service/s3"
)

// API is the subset of the SDK S3 client used by Client; it exists so tests
// can substitute a fake.
type API interface {
	DeleteObject(ctx context.Context, in *s3.DeleteObjectInput, opts ...func(*s3.Options)) (*s3.DeleteObjectOutput, error)
}

// Client deletes objects in one image bucket.
type Client struct {
	api    API
	bucket string
}

// NewClient creates a Client backed by the real S3 API. region may be empty to
// use the default resolution chain. No network call is made.
func NewClient(ctx context.Context, region, bucket string) (*Client, error) {
	var loadOpts []func(*awsconfig.LoadOptions) error
	if region != "" {
		loadOpts = append(loadOpts, awsconfig.WithRegion(region))
	}
	cfg, err := awsconfig.LoadDefaultConfig(ctx, loadOpts...)
	if err != nil {
		return nil, fmt.Errorf("s3img: load aws config: %w", err)
	}
	return NewClientWithAPI(s3.NewFromConfig(cfg), bucket), nil
}

// NewClientFromConfig creates a Client from an already loaded AWS config.
func NewClientFromConfig(cfg aws.Config, bucket string) *Client {
	return NewClientWithAPI(s3.NewFromConfig(cfg), bucket)
}

// NewClientWithAPI wraps an existing API implementation (used by tests).
func NewClientWithAPI(api API, bucket string) *Client {
	return &Client{api: api, bucket: bucket}
}

// Delete removes the object at key. It fails closed on an empty bucket or key
// without calling S3. Deleting a missing key is not an error in S3.
func (c *Client) Delete(ctx context.Context, key string) error {
	if c.bucket == "" {
		return errors.New("s3img: bucket is not configured")
	}
	if key == "" {
		return errors.New("s3img: key is required")
	}
	_, err := c.api.DeleteObject(ctx, &s3.DeleteObjectInput{Bucket: &c.bucket, Key: &key})
	if err != nil {
		return fmt.Errorf("s3img: delete object: %w", err)
	}
	return nil
}
