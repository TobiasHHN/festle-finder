//go:build emulator

// Feature 017, T-8 (AC-10): presigned S3 POST form from POST /uploads against the emulator's S3,
// and image cleanup when the event is deleted.
package emulatortest

import (
	"bytes"
	"context"
	"crypto/tls"
	"crypto/x509"
	"encoding/xml"
	"errors"
	"io"
	"mime/multipart"
	"net"
	"net/http"
	"net/url"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/s3"
)

type upForm struct {
	Key       string            `json:"key"`
	URL       string            `json:"url"`
	Fields    map[string]string `json:"fields"`
	ExpiresAt string            `json:"expiresAt"`
}

// upPNG returns a tiny valid PNG padded to exactly n bytes (n >= 67).
func upPNG(n int) []byte {
	b := []byte{0x89, 'P', 'N', 'G', '\r', '\n', 0x1a, '\n',
		0, 0, 0, 13, 'I', 'H', 'D', 'R', 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0, 0x1f, 0x15, 0xc4, 0x89,
		0, 0, 0, 0, 'I', 'E', 'N', 'D', 0xae, 0x42, 0x60, 0x82}
	for len(b) < n {
		b = append(b, 0)
	}
	return b
}

// upHTTP is a client for the emulator's S3 endpoint: trusts AWS_CA_BUNDLE, never follows redirects.
func upHTTP(t *testing.T) *http.Client {
	t.Helper()
	pem, err := os.ReadFile(os.Getenv("AWS_CA_BUNDLE"))
	if err != nil {
		t.Fatalf("read AWS_CA_BUNDLE: %v", err)
	}
	pool := x509.NewCertPool()
	if !pool.AppendCertsFromPEM(pem) {
		t.Fatal("AWS_CA_BUNDLE contains no certificate")
	}
	return &http.Client{
		Timeout:       30 * time.Second,
		Transport:     &http.Transport{TLSClientConfig: &tls.Config{RootCAs: pool, MinVersion: tls.VersionTLS12}},
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}
}

type upResult struct {
	Status int
	Code   string // S3 error code from the XML body, empty on success
	Body   string
}

// upPost posts fields plus the file (last part) to the emulator, never to the URL in the form.
func upPost(t *testing.T, fields map[string]string, content []byte) upResult {
	t.Helper()
	target := res.Endpoint + "/" + res.Bucket + "/"
	u, err := url.Parse(target)
	if err != nil {
		t.Fatalf("parse %s: %v", target, err)
	}
	if host, _, _ := net.SplitHostPort(u.Host); host != "127.0.0.1" || u.Scheme != "https" {
		t.Fatalf("refusing to post to %s: not the local emulator", target)
	}
	var buf bytes.Buffer
	mw := multipart.NewWriter(&buf)
	for k, v := range fields {
		if err := mw.WriteField(k, v); err != nil {
			t.Fatal(err)
		}
	}
	fw, err := mw.CreateFormFile("file", "upload.png")
	if err != nil {
		t.Fatal(err)
	}
	fw.Write(content)
	mw.Close()
	req, err := http.NewRequest(http.MethodPost, target, &buf)
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set("Content-Type", mw.FormDataContentType())
	resp, err := upHTTP(t).Do(req)
	if err != nil {
		t.Fatalf("POST %s: %v", target, err)
	}
	defer resp.Body.Close()
	body, _ := io.ReadAll(resp.Body)
	var x struct {
		Code string `xml:"Code"`
	}
	_ = xml.Unmarshal(body, &x)
	return upResult{Status: resp.StatusCode, Code: x.Code, Body: string(body)}
}

func upCopy(m map[string]string) map[string]string {
	c := make(map[string]string, len(m))
	for k, v := range m {
		c[k] = v
	}
	return c
}

// upForm requests a form as creator sub.
func upGetForm(t *testing.T, sub string, size int) upForm {
	t.Helper()
	r := call(t, "POST", "/uploads", asCreator(sub), map[string]any{"contentType": "image/png", "size": size})
	if r.Status != 200 {
		t.Fatalf("POST /uploads: %d %s", r.Status, r.Body)
	}
	var f upForm
	r.decode(t, &f)
	if f.Key == "" || len(f.Fields) == 0 {
		t.Fatalf("incomplete form: %s", r.Body)
	}
	if !strings.HasPrefix(f.Key, "images/"+sub+"/") || !strings.HasSuffix(f.Key, ".png") {
		t.Fatalf("unexpected key %q", f.Key)
	}
	return f
}

// upHead returns the HeadObject result, and whether the error is a real 404.
func upHead(key string) (*s3.HeadObjectOutput, bool, error) {
	out, err := s3c.HeadObject(context.Background(), &s3.HeadObjectInput{Bucket: aws.String(res.Bucket), Key: aws.String(key)})
	if err == nil {
		return out, false, nil
	}
	status404 := false
	var he interface{ HTTPStatusCode() int }
	if errors.As(err, &he) && he.HTTPStatusCode() == 404 {
		status404 = true
	}
	return nil, status404, err
}

func upCleanupObject(t *testing.T, key string) {
	t.Cleanup(func() {
		_, _ = s3c.DeleteObject(context.Background(), &s3.DeleteObjectInput{Bucket: aws.String(res.Bucket), Key: aws.String(key)})
	})
}

func upAssertAbsent(t *testing.T, key, what string) {
	t.Helper()
	_, notFound, err := upHead(key)
	if err == nil {
		t.Fatalf("%s: object %s exists", what, key)
	}
	if !notFound {
		t.Fatalf("%s: HeadObject %s: expected 404, got other error: %v", what, key, err)
	}
}

// AC-10: form -> upload to the emulator -> object with content and type -> attach -> delete event -> 404.
func TestUploadsFormUploadAndCleanup(t *testing.T) {
	sub := newUser(t, res.UserPoolID)
	f := upGetForm(t, sub, 4096)
	upCleanupObject(t, f.Key)
	if f.Fields["key"] != f.Key {
		t.Errorf("form key field %q != key %q", f.Fields["key"], f.Key)
	}
	content := upPNG(2048)

	r := upPost(t, f.Fields, content)
	if r.Status < 200 || r.Status > 299 {
		t.Fatalf("upload: status %d code %q body %s", r.Status, r.Code, r.Body)
	}

	head, _, err := upHead(f.Key)
	if err != nil {
		t.Fatalf("HeadObject after upload: %v", err)
	}
	if aws.ToString(head.ContentType) != "image/png" {
		t.Errorf("content type %q, want image/png", aws.ToString(head.ContentType))
	}
	if aws.ToInt64(head.ContentLength) != int64(len(content)) {
		t.Errorf("content length %d, want %d", aws.ToInt64(head.ContentLength), len(content))
	}
	got, err := s3c.GetObject(context.Background(), &s3.GetObjectInput{Bucket: aws.String(res.Bucket), Key: aws.String(f.Key)})
	if err != nil {
		t.Fatalf("GetObject: %v", err)
	}
	body, _ := io.ReadAll(got.Body)
	got.Body.Close()
	if !bytes.Equal(body, content) {
		t.Errorf("object content differs (%d bytes, want %d)", len(body), len(content))
	}

	// attach to a new event
	cr := call(t, "POST", "/events", asCreator(sub), validEvent(uniqueID("img")))
	if cr.Status != 201 {
		t.Fatalf("create event: %d %s", cr.Status, cr.Body)
	}
	var ev map[string]any
	cr.decode(t, &ev)
	id, _ := ev["id"].(string)
	if id == "" {
		t.Fatalf("no event id: %s", cr.Body)
	}
	upd := validEvent(uniqueID("img"))
	upd["imageKeys"] = []string{f.Key}
	pr := call(t, "PUT", "/events/"+id, asCreator(sub), upd)
	if pr.Status != 200 {
		t.Fatalf("attach image: %d %s", pr.Status, pr.Body)
	}
	var after struct {
		ImageKeys []string `json:"imageKeys"`
	}
	pr.decode(t, &after)
	if len(after.ImageKeys) != 1 || after.ImageKeys[0] != f.Key {
		t.Fatalf("imageKeys = %v, want [%s]", after.ImageKeys, f.Key)
	}
	if _, _, err := upHead(f.Key); err != nil {
		t.Fatalf("object must still exist before the event is deleted: %v", err)
	}

	dr := call(t, "DELETE", "/events/"+id, asCreator(sub), nil)
	if dr.Status != 204 && dr.Status != 200 {
		t.Fatalf("delete event: %d %s", dr.Status, dr.Body)
	}
	deadline := time.Now().Add(5 * time.Second)
	for {
		_, notFound, err := upHead(f.Key)
		if err != nil {
			if !notFound {
				t.Fatalf("HeadObject after delete: expected 404, got %v", err)
			}
			break
		}
		if time.Now().After(deadline) {
			t.Fatalf("object %s still exists 5s after the event was deleted (API log: %s)", f.Key, apiLogPath)
		}
		time.Sleep(200 * time.Millisecond)
	}
}

// AC-10: a file above the signed size is rejected, nothing is stored.
func TestUploadsOversizedRejected(t *testing.T) {
	sub := newUser(t, res.UserPoolID)
	f := upGetForm(t, sub, 1024)
	upCleanupObject(t, f.Key)
	r := upPost(t, f.Fields, upPNG(1025))
	if r.Status != 400 || r.Code != "EntityTooLarge" {
		t.Fatalf("oversized upload: status %d code %q, want 400 EntityTooLarge; body %s", r.Status, r.Code, r.Body)
	}
	upAssertAbsent(t, f.Key, "after rejected oversized upload")

	// exactly the signed size is accepted
	g := upGetForm(t, sub, 1024)
	upCleanupObject(t, g.Key)
	if r := upPost(t, g.Fields, upPNG(1024)); r.Status < 200 || r.Status > 299 {
		t.Fatalf("upload of exactly the signed size: status %d code %q body %s", r.Status, r.Code, r.Body)
	}
}

// Tampered form fields break the signed policy.
func TestUploadsTamperedFieldRejected(t *testing.T) {
	sub := newUser(t, res.UserPoolID)
	f := upGetForm(t, sub, 4096)
	upCleanupObject(t, f.Key)

	other := "images/" + sub + "/01ARZ3NDEKTSV4RRFFQ69G5FAV.png"
	upCleanupObject(t, other)
	cases := map[string]func(m map[string]string){
		"other key":          func(m map[string]string) { m["key"] = other },
		"other content type": func(m map[string]string) { m["Content-Type"] = "text/html" },
	}
	for name, mut := range cases {
		t.Run(name, func(t *testing.T) {
			fields := upCopy(f.Fields)
			mut(fields)
			r := upPost(t, fields, upPNG(512))
			if r.Status < 400 || r.Status > 499 {
				t.Fatalf("tampered upload: status %d code %q body %s, want 4xx", r.Status, r.Code, r.Body)
			}
			t.Logf("tampered: status %d code %s", r.Status, r.Code)
			upAssertAbsent(t, f.Key, "after tampered upload")
			upAssertAbsent(t, other, "after tampered upload")
		})
	}
}

// Only creators get a form.
func TestUploadsRoleCheck(t *testing.T) {
	sub := newUser(t, res.UserPoolID)
	body := map[string]any{"contentType": "image/png", "size": 100}
	assertError(t, call(t, "POST", "/uploads", asViewer(sub), body), 403, "FORBIDDEN")
	assertError(t, call(t, "POST", "/uploads", anonymous(), body), 401, "UNAUTHORIZED")
	big := map[string]any{"contentType": "image/png", "size": 5242881}
	if r := call(t, "POST", "/uploads", asCreator(sub), big); r.Status != 400 {
		t.Errorf("size above 5 MiB: status %d, want 400 (%s)", r.Status, r.Body)
	}
}
