package s3post

import (
	"context"
	"errors"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
)

// ErrBucketNotConfigured is returned when the presigner has no bucket name.
var ErrBucketNotConfigured = errors.New("s3post: image bucket not configured")

// Presigner issues presigned POST forms using credentials fetched per call.
type Presigner struct {
	bucket, region string
	creds          aws.CredentialsProvider
	now            func() time.Time
	ttl            time.Duration
}

// NewPresigner creates a Presigner. Credentials are retrieved on every Presign
// call (the provider handles caching/refresh), never stored here.
func NewPresigner(bucket, region string, creds aws.CredentialsProvider, now func() time.Time, ttl time.Duration) *Presigner {
	return &Presigner{bucket: bucket, region: region, creds: creds, now: now, ttl: ttl}
}

// Presign returns a form allowing a single upload of 1..size bytes of
// contentType to key.
func (p *Presigner) Presign(ctx context.Context, key, contentType string, size int64) (Form, error) {
	if p.bucket == "" {
		return Form{}, ErrBucketNotConfigured
	}
	cr, err := p.creds.Retrieve(ctx)
	if err != nil {
		return Form{}, err
	}
	return Sign(Credentials{cr.AccessKeyID, cr.SecretAccessKey, cr.SessionToken}, Request{
		Bucket: p.bucket, Region: p.region, Key: key, ContentType: contentType,
		MaxSize: size, Now: p.now(), TTL: p.ttl,
	})
}
