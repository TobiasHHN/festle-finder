package s3post

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
)

type stubCreds struct {
	calls int
	creds aws.Credentials
	err   error
}

func (s *stubCreds) Retrieve(context.Context) (aws.Credentials, error) {
	s.calls++
	return s.creds, s.err
}

func newStub(token string) *stubCreds {
	return &stubCreds{creds: aws.Credentials{
		AccessKeyID: "AKIAIOSFODNN7EXAMPLE", SecretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY", SessionToken: token}}
}

func now() time.Time { return testNow }

func TestPresignRetrievesPerCall(t *testing.T) {
	s := newStub("FQoDYXdzEXAMPLETOKEN")
	p := NewPresigner("my-bucket", "eu-central-1", s, now, 15*time.Minute)
	for i := 1; i <= 2; i++ {
		f, err := p.Presign(context.Background(), "events/e1/img.jpg", "image/jpeg", 1048576)
		if err != nil {
			t.Fatal(err)
		}
		if s.calls != i {
			t.Errorf("Retrieve calls = %d, want %d", s.calls, i)
		}
		// same inputs as the pinned vector -> same signature
		if f.Fields["X-Amz-Signature"] != vecSig {
			t.Errorf("signature = %s", f.Fields["X-Amz-Signature"])
		}
		if f.Fields["X-Amz-Security-Token"] != "FQoDYXdzEXAMPLETOKEN" {
			t.Error("session token not propagated")
		}
	}
}

func TestPresignNoToken(t *testing.T) {
	p := NewPresigner("b", "eu-central-1", newStub(""), now, time.Minute)
	f, err := p.Presign(context.Background(), "k", "image/png", 10)
	if err != nil {
		t.Fatal(err)
	}
	if _, ok := f.Fields["X-Amz-Security-Token"]; ok {
		t.Error("unexpected token field")
	}
}

func TestPresignEmptyBucket(t *testing.T) {
	s := newStub("")
	p := NewPresigner("", "eu-central-1", s, now, time.Minute)
	_, err := p.Presign(context.Background(), "k", "image/png", 10)
	if !errors.Is(err, ErrBucketNotConfigured) {
		t.Fatalf("err = %v", err)
	}
	if s.calls != 0 {
		t.Error("Retrieve must not be called")
	}
}

func TestPresignRetrieveError(t *testing.T) {
	boom := errors.New("boom")
	s := newStub("")
	s.err = boom
	p := NewPresigner("b", "eu-central-1", s, now, time.Minute)
	if _, err := p.Presign(context.Background(), "k", "image/png", 10); !errors.Is(err, boom) {
		t.Fatalf("err = %v", err)
	}
}
