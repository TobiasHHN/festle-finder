package s3img

import (
	"context"
	"errors"
	"testing"

	"github.com/aws/aws-sdk-go-v2/service/s3"
)

type stubAPI struct {
	calls  int
	bucket string
	key    string
	err    error
}

func (s *stubAPI) DeleteObject(_ context.Context, in *s3.DeleteObjectInput, _ ...func(*s3.Options)) (*s3.DeleteObjectOutput, error) {
	s.calls++
	s.bucket, s.key = *in.Bucket, *in.Key
	return &s3.DeleteObjectOutput{}, s.err
}

func TestDeleteSendsBucketAndKey(t *testing.T) {
	api := &stubAPI{}
	if err := NewClientWithAPI(api, "b").Delete(context.Background(), "events/1/a.jpg"); err != nil {
		t.Fatal(err)
	}
	if api.calls != 1 || api.bucket != "b" || api.key != "events/1/a.jpg" {
		t.Fatalf("got %+v", api)
	}
}

func TestDeleteWrapsError(t *testing.T) {
	boom := errors.New("boom")
	err := NewClientWithAPI(&stubAPI{err: boom}, "b").Delete(context.Background(), "k")
	if !errors.Is(err, boom) {
		t.Fatalf("want wrapped boom, got %v", err)
	}
}

func TestDeleteEmptyArgs(t *testing.T) {
	for _, tc := range []struct{ bucket, key string }{{"", "k"}, {"b", ""}} {
		api := &stubAPI{}
		if err := NewClientWithAPI(api, tc.bucket).Delete(context.Background(), tc.key); err == nil {
			t.Fatalf("%+v: expected error", tc)
		}
		if api.calls != 0 {
			t.Fatalf("%+v: API called", tc)
		}
	}
}

func TestNewClientNoNetwork(t *testing.T) {
	if _, err := NewClient(context.Background(), "eu-central-1", "b"); err != nil {
		t.Fatal(err)
	}
}
