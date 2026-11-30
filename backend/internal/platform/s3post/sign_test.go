package s3post

import (
	"encoding/base64"
	"encoding/json"
	"reflect"
	"testing"
	"time"
)

// Pinned vector, computed independently with Python (hmac/hashlib, no shared code):
//
//	secret = "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY"; akid = "AKIAIOSFODNN7EXAMPLE"
//	policy = <compact JSON below>; b64 = base64.b64encode(policy.encode()).decode()
//	h = lambda k, m: hmac.new(k, m.encode(), hashlib.sha256).digest()
//	k = h(("AWS4"+secret).encode(), "20300102"); k = h(k, "eu-central-1")
//	k = h(k, "s3"); k = h(k, "aws4_request")
//	sig = hmac.new(k, b64.encode(), hashlib.sha256).hexdigest()
const (
	vecPolicy = `{"expiration":"2030-01-02T03:19:05Z","conditions":[{"bucket":"my-bucket"},{"key":"events/e1/img.jpg"},{"Content-Type":"image/jpeg"},["content-length-range",1,1048576],{"x-amz-algorithm":"AWS4-HMAC-SHA256"},{"x-amz-credential":"AKIAIOSFODNN7EXAMPLE/20300102/eu-central-1/s3/aws4_request"},{"x-amz-date":"20300102T030405Z"},{"x-amz-security-token":"FQoDYXdzEXAMPLETOKEN"}]}`
	vecSig    = "fb0140bb8150b40a5502f651b62dae8e37b6afe2aaca7a321718eaea75fac5df"
)

var testNow = time.Date(2030, 1, 2, 3, 4, 5, 0, time.UTC)

func testCreds(token string) Credentials {
	return Credentials{"AKIAIOSFODNN7EXAMPLE", "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY", token}
}

func testReq() Request {
	return Request{Bucket: "my-bucket", Region: "eu-central-1", Key: "events/e1/img.jpg",
		ContentType: "image/jpeg", MaxSize: 1048576, Now: testNow, TTL: 15 * time.Minute}
}

func TestSignPinnedVector(t *testing.T) {
	f, err := Sign(testCreds("FQoDYXdzEXAMPLETOKEN"), testReq())
	if err != nil {
		t.Fatal(err)
	}
	raw, _ := base64.StdEncoding.DecodeString(f.Fields["Policy"])
	if string(raw) != vecPolicy {
		t.Fatalf("policy mismatch:\n got %s\nwant %s", raw, vecPolicy)
	}
	if f.Fields["X-Amz-Signature"] != vecSig {
		t.Fatalf("signature = %s, want %s", f.Fields["X-Amz-Signature"], vecSig)
	}
}

func TestSignPolicyConditions(t *testing.T) {
	f, err := Sign(testCreds(""), testReq())
	if err != nil {
		t.Fatal(err)
	}
	raw, _ := base64.StdEncoding.DecodeString(f.Fields["Policy"])
	var p struct {
		Expiration string
		Conditions []any
	}
	if err := json.Unmarshal(raw, &p); err != nil {
		t.Fatal(err)
	}
	if p.Expiration != "2030-01-02T03:19:05Z" {
		t.Errorf("expiration = %s", p.Expiration)
	}
	want := []any{
		map[string]any{"bucket": "my-bucket"},
		map[string]any{"key": "events/e1/img.jpg"},
		map[string]any{"Content-Type": "image/jpeg"},
		[]any{"content-length-range", float64(1), float64(1048576)},
		map[string]any{"x-amz-algorithm": "AWS4-HMAC-SHA256"},
		map[string]any{"x-amz-credential": "AKIAIOSFODNN7EXAMPLE/20300102/eu-central-1/s3/aws4_request"},
		map[string]any{"x-amz-date": "20300102T030405Z"},
	}
	if !reflect.DeepEqual(p.Conditions, want) {
		t.Errorf("conditions = %v\nwant %v", p.Conditions, want)
	}
}

func TestSignFieldsAndURL(t *testing.T) {
	base := []string{"key", "Content-Type", "Policy", "X-Amz-Algorithm", "X-Amz-Credential", "X-Amz-Date", "X-Amz-Signature"}
	for _, tok := range []string{"", "TOK"} {
		f, err := Sign(testCreds(tok), testReq())
		if err != nil {
			t.Fatal(err)
		}
		want := len(base)
		if tok != "" {
			want++
			if f.Fields["X-Amz-Security-Token"] != tok {
				t.Errorf("token field = %q", f.Fields["X-Amz-Security-Token"])
			}
		}
		for _, k := range base {
			if f.Fields[k] == "" {
				t.Errorf("missing field %s", k)
			}
		}
		if len(f.Fields) != want {
			t.Errorf("token=%q: %d fields, want %d", tok, len(f.Fields), want)
		}
		if f.Fields["key"] != "events/e1/img.jpg" || f.Fields["Content-Type"] != "image/jpeg" ||
			f.Fields["X-Amz-Date"] != "20300102T030405Z" || f.Fields["X-Amz-Algorithm"] != "AWS4-HMAC-SHA256" {
			t.Errorf("unexpected fields %v", f.Fields)
		}
		if f.URL != "https://my-bucket.s3.eu-central-1.amazonaws.com/" {
			t.Errorf("url = %s", f.URL)
		}
		if !f.ExpiresAt.Equal(testNow.Add(15*time.Minute)) || f.ExpiresAt.Location() != time.UTC {
			t.Errorf("expiresAt = %v", f.ExpiresAt)
		}
	}
}

func TestSignNonUTCNow(t *testing.T) {
	r := testReq()
	r.Now = testNow.In(time.FixedZone("x", 2*3600))
	f, err := Sign(testCreds("FQoDYXdzEXAMPLETOKEN"), r)
	if err != nil {
		t.Fatal(err)
	}
	if f.Fields["X-Amz-Signature"] != vecSig {
		t.Error("signature must not depend on the zone of Now")
	}
}

func TestSignValidation(t *testing.T) {
	cases := map[string]func(*Credentials, *Request){
		"bucket":      func(_ *Credentials, r *Request) { r.Bucket = "" },
		"region":      func(_ *Credentials, r *Request) { r.Region = "" },
		"key":         func(_ *Credentials, r *Request) { r.Key = "" },
		"contenttype": func(_ *Credentials, r *Request) { r.ContentType = "" },
		"akid":        func(c *Credentials, _ *Request) { c.AccessKeyID = "" },
		"secret":      func(c *Credentials, _ *Request) { c.SecretAccessKey = "" },
		"maxsize":     func(_ *Credentials, r *Request) { r.MaxSize = 0 },
		"ttl":         func(_ *Credentials, r *Request) { r.TTL = 0 },
	}
	for name, mut := range cases {
		c, r := testCreds(""), testReq()
		mut(&c, &r)
		if _, err := Sign(c, r); err == nil {
			t.Errorf("%s: expected error", name)
		}
	}
}
