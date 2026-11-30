// Package s3post builds presigned S3 POST forms (browser-based uploads with a
// signed POST policy, SigV4). It needs no AWS service client: only the
// HMAC-SHA256 signing derivation documented by AWS.
package s3post

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"time"
)

// Credentials are the (possibly temporary) AWS credentials used to sign.
type Credentials struct{ AccessKeyID, SecretAccessKey, SessionToken string }

// Request describes the upload the form permits.
type Request struct {
	Bucket, Region, Key, ContentType string
	MaxSize                          int64 // upper bound of content-length-range (lower bound is 1)
	Now                              time.Time
	TTL                              time.Duration
}

// Form is what the client needs to POST a file to S3 (multipart: Fields first,
// the "file" part last).
type Form struct {
	URL       string
	Fields    map[string]string
	ExpiresAt time.Time
}

const algorithm = "AWS4-HMAC-SHA256"

// Sign builds the POST policy and its SigV4 signature.
//
// The policy "expiration" is Now+TTL in UTC, formatted exactly as
// "2006-01-02T15:04:05Z" (ISO 8601 with a literal Z, accepted by S3).
func Sign(c Credentials, r Request) (Form, error) {
	switch {
	case r.Bucket == "":
		return Form{}, errors.New("s3post: bucket is empty")
	case r.Region == "":
		return Form{}, errors.New("s3post: region is empty")
	case r.Key == "":
		return Form{}, errors.New("s3post: key is empty")
	case r.ContentType == "":
		return Form{}, errors.New("s3post: content type is empty")
	case c.AccessKeyID == "" || c.SecretAccessKey == "":
		return Form{}, errors.New("s3post: credentials are empty")
	case r.MaxSize < 1:
		return Form{}, errors.New("s3post: max size must be >= 1")
	case r.TTL <= 0:
		return Form{}, errors.New("s3post: ttl must be > 0")
	}

	now := r.Now.UTC()
	expires := now.Add(r.TTL)
	day := now.Format("20060102")
	amzDate := now.Format("20060102T150405Z")
	credential := fmt.Sprintf("%s/%s/%s/s3/aws4_request", c.AccessKeyID, day, r.Region)

	conds := []any{
		map[string]string{"bucket": r.Bucket},
		map[string]string{"key": r.Key},
		map[string]string{"Content-Type": r.ContentType},
		[]any{"content-length-range", 1, r.MaxSize},
		map[string]string{"x-amz-algorithm": algorithm},
		map[string]string{"x-amz-credential": credential},
		map[string]string{"x-amz-date": amzDate},
	}
	if c.SessionToken != "" {
		conds = append(conds, map[string]string{"x-amz-security-token": c.SessionToken})
	}
	policy, err := json.Marshal(struct {
		Expiration string `json:"expiration"`
		Conditions []any  `json:"conditions"`
	}{expires.Format("2006-01-02T15:04:05Z"), conds})
	if err != nil {
		return Form{}, err
	}
	policyB64 := base64.StdEncoding.EncodeToString(policy)

	k := hmacSHA256([]byte("AWS4"+c.SecretAccessKey), day)
	k = hmacSHA256(k, r.Region)
	k = hmacSHA256(k, "s3")
	k = hmacSHA256(k, "aws4_request")
	sig := hex.EncodeToString(hmacSHA256(k, policyB64))

	fields := map[string]string{
		"key":              r.Key,
		"Content-Type":     r.ContentType,
		"Policy":           policyB64,
		"X-Amz-Algorithm":  algorithm,
		"X-Amz-Credential": credential,
		"X-Amz-Date":       amzDate,
		"X-Amz-Signature":  sig,
	}
	if c.SessionToken != "" {
		fields["X-Amz-Security-Token"] = c.SessionToken
	}
	return Form{
		URL:       fmt.Sprintf("https://%s.s3.%s.amazonaws.com/", r.Bucket, r.Region),
		Fields:    fields,
		ExpiresAt: expires,
	}, nil
}

func hmacSHA256(key []byte, msg string) []byte {
	m := hmac.New(sha256.New, key)
	m.Write([]byte(msg))
	return m.Sum(nil)
}
