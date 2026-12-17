//go:build emulator

// Test harness of feature 017: guard, build and start of cmd/api, shared helpers.
//
// Helper API for the test files of T-6 (events), T-7 (flows) and T-8 (uploads). Keep it stable.
//
//	res                                  resources: res.Table, res.Bucket, res.UserPoolID, res.AdminPoolID, res.Region, res.Endpoint
//	ddbc, s3c, cogc                      AWS clients (DynamoDB, S3 with path style, Cognito IDP), already pointed at the emulator
//	apiBase                              base URL of the running API, e.g. http://127.0.0.1:53211
//	newUser(t, poolID) string            real Cognito user (unique email, suppressed message, deleted at cleanup); returns its sub
//	asViewer(sub), asCreator(sub), asAdmin(sub), anonymous()   identities (see identity)
//	call(t, method, path, id, body) *response   HTTP call; body nil, []byte (raw) or any JSON value; id is an identity
//	(*response).decode(t, &v)            JSON decode of the body (fails the test on error)
//	assertError(t, r, status, code)      status and error code of the {"error":{"code",...}} envelope
//	validEvent(tag) map[string]any       valid create payload, startsAt 30 days ahead, tag goes into the title
//	uniqueID(prefix) string              prefix-<12 hex>; use for titles, cities, names so tests can run again on the same emulator
//	knownGap(t, id, reason, check)       see knownGap
package emulatortest

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	awsconfig "github.com/aws/aws-sdk-go-v2/config"
	"github.com/aws/aws-sdk-go-v2/service/cognitoidentityprovider"
	cogtypes "github.com/aws/aws-sdk-go-v2/service/cognitoidentityprovider/types"
	"github.com/aws/aws-sdk-go-v2/service/s3"
	"github.com/aws/aws-sdk-go-v2/service/sts"
)

const emulatorAccount = "000000000000"

// ---------------------------------------------------------------------------------------------
// Guard (AC-5): independent of the shell guard in scripts/emulator/lib.sh.

// forbiddenEnv are variables that would let the SDK use real credentials or another endpoint.
var forbiddenEnv = []string{
	"AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY", "AWS_SESSION_TOKEN", "AWS_SECURITY_TOKEN",
	"AWS_PROFILE", "AWS_DEFAULT_PROFILE", "AWS_WEB_IDENTITY_TOKEN_FILE", "AWS_ROLE_ARN",
	"AWS_ROLE_SESSION_NAME", "AWS_CONTAINER_CREDENTIALS_RELATIVE_URI",
	"AWS_CONTAINER_CREDENTIALS_FULL_URI", "AWS_CONTAINER_AUTHORIZATION_TOKEN",
	"AWS_IGNORE_CONFIGURED_ENDPOINT_URLS",
}

// checkEmulatorEnv is the pure part of the guard. It accepts only an https endpoint whose host is
// exactly 127.0.0.1 (no userinfo, explicit port, no path) and refuses real credential variables
// and per-service endpoint overrides. environ has the os.Environ form (KEY=value).
func checkEmulatorEnv(environ []string) error {
	env := map[string]string{}
	for _, kv := range environ {
		k, v, ok := strings.Cut(kv, "=")
		if !ok || k == "" {
			continue
		}
		env[strings.ToUpper(k)] = v
	}
	for _, k := range forbiddenEnv {
		if env[k] != "" {
			return fmt.Errorf("guard: %s is set; run through scripts/emulator/test.sh (it isolates the AWS environment)", k)
		}
	}
	for k := range env {
		if strings.HasPrefix(k, "AWS_ENDPOINT_URL_") {
			return fmt.Errorf("guard: %s is set; per-service endpoint overrides are not allowed", k)
		}
	}
	raw := env["AWS_ENDPOINT_URL"]
	if raw == "" {
		return errors.New("guard: AWS_ENDPOINT_URL is not set; run through scripts/emulator/test.sh")
	}
	u, err := url.Parse(raw)
	if err != nil {
		return fmt.Errorf("guard: AWS_ENDPOINT_URL is not a valid URL: %v", err)
	}
	switch {
	case u.Scheme != "https":
		return fmt.Errorf("guard: AWS_ENDPOINT_URL must use https (got %q)", raw)
	case u.User != nil:
		return fmt.Errorf("guard: AWS_ENDPOINT_URL must not contain userinfo (got %q)", raw)
	case u.Opaque != "" || u.RawQuery != "" || u.Fragment != "" || (u.Path != "" && u.Path != "/"):
		return fmt.Errorf("guard: AWS_ENDPOINT_URL must be only scheme, host and port (got %q)", raw)
	case u.Hostname() != "127.0.0.1":
		return fmt.Errorf("guard: AWS_ENDPOINT_URL host must be exactly 127.0.0.1 (got %q)", raw)
	case u.Port() == "":
		return fmt.Errorf("guard: AWS_ENDPOINT_URL needs an explicit port (got %q)", raw)
	}
	if p := env["EMULATOR_PORT"]; p != "" && p != u.Port() {
		return fmt.Errorf("guard: EMULATOR_PORT %s does not match the endpoint port %s", p, u.Port())
	}
	for _, k := range []string{"AWS_SHARED_CREDENTIALS_FILE", "AWS_CA_BUNDLE", "AWS_REGION"} {
		if env[k] == "" {
			return fmt.Errorf("guard: %s is not set; run through scripts/emulator/test.sh", k)
		}
	}
	return nil
}

// ---------------------------------------------------------------------------------------------
// Shared state, set up once in TestMain.

type resources struct {
	Table, Bucket, UserPoolID, AdminPoolID, Region, Endpoint string
}

var (
	res        resources
	awsCfg     aws.Config
	cogc       *cognitoidentityprovider.Client
	s3c        *s3.Client
	apiBase    string
	apiLogPath string
)

func TestMain(m *testing.M) {
	os.Exit(runMain(m))
}

func runMain(m *testing.M) (code int) {
	fail := func(format string, a ...any) int {
		fmt.Fprintf(os.Stderr, "emulatortest: "+format+"\n", a...)
		return 1
	}
	if err := checkEmulatorEnv(os.Environ()); err != nil {
		return fail("%v", err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	var err error
	awsCfg, err = awsconfig.LoadDefaultConfig(ctx)
	if err != nil {
		return fail("load AWS config: %v", err)
	}
	// First AWS call: the account must be the emulator's. Nothing else runs before this passes.
	id, err := sts.NewFromConfig(awsCfg).GetCallerIdentity(ctx, &sts.GetCallerIdentityInput{})
	if err != nil {
		return fail("guard: STS GetCallerIdentity failed (is the emulator running? make emulator-up): %v", err)
	}
	if aws.ToString(id.Account) != emulatorAccount {
		return fail("guard: account is %q, expected %s; refusing to continue", aws.ToString(id.Account), emulatorAccount)
	}

	res = resources{
		Table: os.Getenv("TABLE_NAME"), Bucket: os.Getenv("IMAGE_BUCKET"),
		UserPoolID: os.Getenv("USER_POOL_ID"), AdminPoolID: os.Getenv("ADMIN_POOL_ID"),
		Region: os.Getenv("AWS_REGION"), Endpoint: os.Getenv("AWS_ENDPOINT_URL"),
	}
	for k, v := range map[string]string{"TABLE_NAME": res.Table, "IMAGE_BUCKET": res.Bucket, "USER_POOL_ID": res.UserPoolID, "ADMIN_POOL_ID": res.AdminPoolID} {
		if v == "" {
			return fail("%s is not set; run through scripts/emulator/test.sh", k)
		}
	}
	cogc = cognitoidentityprovider.NewFromConfig(awsCfg)
	s3c = s3.NewFromConfig(awsCfg, func(o *s3.Options) { o.UsePathStyle = true })
	initDynamo()

	stop, err := startAPI()
	if err != nil {
		return fail("%v", err)
	}
	defer stop()
	// A Ctrl-C must not leave the API process behind.
	sig := make(chan os.Signal, 1)
	signal.Notify(sig, os.Interrupt)
	go func() { <-sig; stop(); os.Exit(130) }()

	code = m.Run()
	if code != 0 {
		fmt.Fprintf(os.Stderr, "emulatortest: tests failed; API log: %s\n", apiLogPath)
	}
	return code
}

// ---------------------------------------------------------------------------------------------
// The API process.

// apiEnv builds the environment of the API process: only what it needs, no DYNAMODB_ENDPOINT.
func apiEnv(environ []string, port string) []string {
	have := map[string]string{}
	for _, kv := range environ {
		if k, v, ok := strings.Cut(kv, "="); ok {
			have[strings.ToUpper(k)] = v
		}
	}
	out := []string{"PORT=" + port}
	add := func(k string) {
		if v := have[strings.ToUpper(k)]; v != "" {
			out = append(out, k+"="+v)
		}
	}
	for _, k := range []string{
		"TABLE_NAME", "USER_POOL_ID", "ADMIN_POOL_ID", "IMAGE_BUCKET", "AWS_REGION",
		"AWS_ENDPOINT_URL", "AWS_SHARED_CREDENTIALS_FILE", "AWS_CONFIG_FILE", "AWS_CA_BUNDLE",
		// what the OS needs to start a process and open sockets
		"PATH", "SystemRoot", "windir", "TEMP", "TMP", "TMPDIR", "HOME", "USERPROFILE",
	} {
		add(k)
	}
	out = append(out, "AWS_EC2_METADATA_DISABLED=true", "AWS_DISABLE_HOST_PREFIX_INJECTION=true")
	return out
}

func repoPath(elem ...string) string {
	wd, _ := os.Getwd() // backend/emulatortest while running tests
	return filepath.Join(append([]string{wd, "..", ".."}, elem...)...)
}

func freePort() (string, error) {
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return "", err
	}
	defer l.Close()
	_, p, err := net.SplitHostPort(l.Addr().String())
	return p, err
}

// startAPI builds cmd/api into a temp dir and starts it. The returned stop func kills it.
func startAPI() (stop func(), err error) {
	dir, err := os.MkdirTemp("", "emulatortest-api-")
	if err != nil {
		return nil, err
	}
	exe := filepath.Join(dir, "api")
	if runtime.GOOS == "windows" {
		exe += ".exe"
	}
	build := exec.Command("go", "build", "-o", exe, "./cmd/api")
	build.Dir = filepath.Join("..") // backend/
	if out, err := build.CombinedOutput(); err != nil {
		os.RemoveAll(dir)
		return nil, fmt.Errorf("go build ./cmd/api failed: %v\n%s", err, out)
	}

	apiLogPath = os.Getenv("EMULATOR_API_LOG")
	if apiLogPath == "" {
		apiLogPath = repoPath(".emulator", "api.log")
	}
	if err := os.MkdirAll(filepath.Dir(apiLogPath), 0o755); err != nil {
		os.RemoveAll(dir)
		return nil, err
	}
	logf, err := os.Create(apiLogPath)
	if err != nil {
		os.RemoveAll(dir)
		return nil, err
	}
	port, err := freePort()
	if err != nil {
		logf.Close()
		os.RemoveAll(dir)
		return nil, err
	}
	cmd := exec.Command(exe)
	cmd.Env = apiEnv(os.Environ(), port)
	cmd.Stdout, cmd.Stderr = logf, logf
	if err := cmd.Start(); err != nil {
		logf.Close()
		os.RemoveAll(dir)
		return nil, fmt.Errorf("start API: %v", err)
	}
	exited := make(chan error, 1)
	go func() { exited <- cmd.Wait() }()

	var once sync.Once
	stop = func() {
		once.Do(func() {
			_ = cmd.Process.Kill()
			select {
			case <-exited:
			case <-time.After(5 * time.Second):
			}
			logf.Close()
			os.RemoveAll(dir)
		})
	}

	apiBase = "http://127.0.0.1:" + port
	deadline := time.Now().Add(30 * time.Second)
	for {
		select {
		case err := <-exited:
			stop()
			return nil, fmt.Errorf("API exited during startup (%v); log: %s", err, apiLogPath)
		default:
		}
		resp, err := http.Get(apiBase + "/health")
		if err == nil {
			resp.Body.Close()
			if resp.StatusCode == http.StatusOK {
				return stop, nil
			}
		}
		if time.Now().After(deadline) {
			stop()
			return nil, fmt.Errorf("API did not answer GET /health within 30s; log: %s", apiLogPath)
		}
		time.Sleep(200 * time.Millisecond)
	}
}

// ---------------------------------------------------------------------------------------------
// Identities, users, HTTP calls.

// identity is the caller of a request: the claims API Gateway would pass in x-amzn-request-context.
// The zero value (anonymous()) sends no header.
type identity struct {
	sub, poolID string
	groups      []string
}

func asViewer(sub string) identity {
	return identity{sub: sub, poolID: res.UserPoolID, groups: []string{}}
}
func asCreator(sub string) identity {
	return identity{sub: sub, poolID: res.UserPoolID, groups: []string{"creator"}}
}
func asAdmin(sub string) identity {
	return identity{sub: sub, poolID: res.AdminPoolID, groups: []string{"admin"}}
}
func anonymous() identity { return identity{} }

func (id identity) header() string {
	if id.sub == "" {
		return ""
	}
	b, _ := json.Marshal(map[string]any{
		"authorizer": map[string]any{"jwt": map[string]any{"claims": map[string]any{
			"sub": id.sub, "iss": "https://cognito-idp.eu-central-1.amazonaws.com/" + id.poolID,
			"cognito:groups": id.groups,
		}}},
	})
	return string(b)
}

func uniqueID(prefix string) string {
	b := make([]byte, 6)
	if _, err := rand.Read(b); err != nil {
		panic(err)
	}
	return prefix + "-" + hex.EncodeToString(b)
}

// newUser creates a real Cognito user with a unique email in poolID and returns its sub.
// The user is deleted when the test ends.
func newUser(t *testing.T, poolID string) string {
	t.Helper()
	email := uniqueID("user") + "@example.test"
	out, err := cogc.AdminCreateUser(context.Background(), &cognitoidentityprovider.AdminCreateUserInput{
		UserPoolId:     aws.String(poolID),
		Username:       aws.String(email),
		MessageAction:  cogtypes.MessageActionTypeSuppress,
		UserAttributes: []cogtypes.AttributeType{{Name: aws.String("email"), Value: aws.String(email)}, {Name: aws.String("email_verified"), Value: aws.String("true")}},
	})
	if err != nil {
		t.Fatalf("AdminCreateUser in %s: %v", poolID, err)
	}
	t.Cleanup(func() {
		_, _ = cogc.AdminDeleteUser(context.Background(), &cognitoidentityprovider.AdminDeleteUserInput{UserPoolId: aws.String(poolID), Username: aws.String(email)})
	})
	for _, a := range out.User.Attributes {
		if aws.ToString(a.Name) == "sub" && aws.ToString(a.Value) != "" {
			return aws.ToString(a.Value)
		}
	}
	t.Fatalf("AdminCreateUser returned no sub attribute for %s", email)
	return ""
}

type response struct {
	Status int
	Header http.Header
	Body   []byte
}

var httpClient = &http.Client{Timeout: 30 * time.Second}

// call sends one request to the API. body: nil (none), []byte (raw) or any value (JSON).
func call(t *testing.T, method, path string, id identity, body any) *response {
	t.Helper()
	var rd io.Reader
	switch b := body.(type) {
	case nil:
	case []byte:
		rd = bytes.NewReader(b)
	default:
		j, err := json.Marshal(b)
		if err != nil {
			t.Fatalf("marshal request body: %v", err)
		}
		rd = bytes.NewReader(j)
	}
	req, err := http.NewRequest(method, apiBase+path, rd)
	if err != nil {
		t.Fatalf("build request: %v", err)
	}
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	if h := id.header(); h != "" {
		req.Header.Set("x-amzn-request-context", h)
	}
	resp, err := httpClient.Do(req)
	if err != nil {
		t.Fatalf("%s %s: %v (API log: %s)", method, path, err, apiLogPath)
	}
	defer resp.Body.Close()
	raw, err := io.ReadAll(resp.Body)
	if err != nil {
		t.Fatalf("%s %s: read body: %v", method, path, err)
	}
	return &response{Status: resp.StatusCode, Header: resp.Header, Body: raw}
}

func (r *response) decode(t *testing.T, v any) {
	t.Helper()
	if err := json.Unmarshal(r.Body, v); err != nil {
		t.Fatalf("decode response (status %d): %v; body: %s", r.Status, err, r.Body)
	}
}

// assertError checks the status and the code of the error envelope.
func assertError(t *testing.T, r *response, status int, code string) {
	t.Helper()
	var e struct {
		Error struct{ Code, Message string } `json:"error"`
	}
	if err := json.Unmarshal(r.Body, &e); err != nil {
		t.Fatalf("expected error %d %s, got status %d with non-JSON body: %s", status, code, r.Status, r.Body)
	}
	if r.Status != status || e.Error.Code != code {
		t.Fatalf("expected %d %s, got %d %s (%s)", status, code, r.Status, e.Error.Code, e.Error.Message)
	}
}

// validEvent returns a valid POST /events payload; startsAt is 30 days ahead. The tag is part of
// the title, so use uniqueID(...) as tag when the test searches for its own events.
func validEvent(tag string) map[string]any {
	return map[string]any{
		"title":       "Emulator " + tag,
		"description": "Created by the emulator tests",
		"type":        "party",
		"startsAt":    time.Now().UTC().Add(30 * 24 * time.Hour).Format(time.RFC3339),
		"address":     map[string]any{"street": "Teststrasse 1", "zip": "10115", "city": "Berlin", "country": "DE"},
		"location":    map[string]any{"lat": 52.52, "lng": 13.405},
		"prices":      []any{map[string]any{"label": "Entry", "amount": 1000, "currency": "EUR"}},
		"menu":        []any{},
	}
}

// ---------------------------------------------------------------------------------------------
// Known gaps (AC-13).

var gapMu sync.Mutex

// evalKnownGap runs check. An error is a known gap: one visible line is written to out and
// failMsg stays empty. No error means the gap is gone: failMsg asks to remove the entry.
func evalKnownGap(id, reason string, check func() error, out io.Writer) (failMsg string) {
	if err := check(); err != nil {
		fmt.Fprintf(out, "KNOWN GAP %s: %s (observed: %v)\n", id, reason, err)
		return ""
	}
	return fmt.Sprintf("known gap %s (%s) no longer reproduces: remove its knownGap entry and the note about it", id, reason)
}

// knownGap documents a deviation of the emulator from AWS. It runs check (which must return an
// error while the emulator deviates). The line "KNOWN GAP <id>: <reason> (observed: ...)" goes to
// stdout and, when EMULATOR_GAPS_FILE is set (scripts/emulator/test.sh does), to that file, which
// the script prints at the end, because `go test ./pkg/...` hides the output of passing packages.
// Only add an entry after showing that the request is valid according to the AWS docs.
func knownGap(t *testing.T, id, reason string, check func() error) {
	t.Helper()
	gapMu.Lock()
	defer gapMu.Unlock()
	var w io.Writer = os.Stdout
	if p := os.Getenv("EMULATOR_GAPS_FILE"); p != "" {
		if f, err := os.OpenFile(p, os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0o644); err == nil {
			defer f.Close()
			w = io.MultiWriter(os.Stdout, f)
		}
	}
	if msg := evalKnownGap(id, reason, check, w); msg != "" {
		t.Fatal(msg)
	}
}

// ---------------------------------------------------------------------------------------------
// Unit cases (they run inside the emulator package, after the guard passed).

func TestCheckEmulatorEnv(t *testing.T) {
	good := []string{
		"AWS_ENDPOINT_URL=https://127.0.0.1:9297", "AWS_SHARED_CREDENTIALS_FILE=/x/creds",
		"AWS_CA_BUNDLE=/x/ca.pem", "AWS_REGION=eu-central-1", "EMULATOR_PORT=9297", "PATH=/bin",
	}
	with := func(extra ...string) []string { return append(append([]string{}, good...), extra...) }
	without := func(prefix string) []string {
		var out []string
		for _, kv := range good {
			if !strings.HasPrefix(kv, prefix) {
				out = append(out, kv)
			}
		}
		return out
	}
	cases := []struct {
		name    string
		environ []string
		wantErr string // substring; empty = accepted
	}{
		{"good", good, ""},
		{"good with slash", with("AWS_ENDPOINT_URL=https://127.0.0.1:9297/"), ""},
		{"real access key", with("AWS_ACCESS_KEY_ID=AKIAREAL"), "AWS_ACCESS_KEY_ID"},
		{"real secret", with("AWS_SECRET_ACCESS_KEY=x"), "AWS_SECRET_ACCESS_KEY"},
		{"session token", with("AWS_SESSION_TOKEN=x"), "AWS_SESSION_TOKEN"},
		{"profile", with("AWS_PROFILE=prod"), "AWS_PROFILE"},
		{"lowercase profile name", with("aws_profile=prod"), "AWS_PROFILE"},
		{"web identity", with("AWS_WEB_IDENTITY_TOKEN_FILE=/t"), "AWS_WEB_IDENTITY_TOKEN_FILE"},
		{"container creds", with("AWS_CONTAINER_CREDENTIALS_FULL_URI=http://x"), "AWS_CONTAINER_CREDENTIALS_FULL_URI"},
		{"service override", with("AWS_ENDPOINT_URL_S3=https://s3.amazonaws.com"), "AWS_ENDPOINT_URL_S3"},
		{"ignore configured endpoints", with("AWS_IGNORE_CONFIGURED_ENDPOINT_URLS=true"), "AWS_IGNORE_CONFIGURED_ENDPOINT_URLS"},
		{"empty cred var is harmless", with("AWS_PROFILE="), ""},
		{"no endpoint", without("AWS_ENDPOINT_URL"), "AWS_ENDPOINT_URL is not set"},
		{"http", with("AWS_ENDPOINT_URL=http://127.0.0.1:9297"), "https"},
		{"localhost", with("AWS_ENDPOINT_URL=https://localhost:9297"), "127.0.0.1"},
		{"other loopback", with("AWS_ENDPOINT_URL=https://127.0.0.2:9297"), "127.0.0.1"},
		{"real host", with("AWS_ENDPOINT_URL=https://dynamodb.eu-central-1.amazonaws.com"), "127.0.0.1"},
		{"userinfo trick", with("AWS_ENDPOINT_URL=https://127.0.0.1@evil.example:9297"), "userinfo"},
		{"userinfo", with("AWS_ENDPOINT_URL=https://u:p@127.0.0.1:9297"), "userinfo"},
		{"suffix host", with("AWS_ENDPOINT_URL=https://127.0.0.1.evil.example:9297"), "127.0.0.1"},
		{"no port", with("AWS_ENDPOINT_URL=https://127.0.0.1"), "port"},
		{"path", with("AWS_ENDPOINT_URL=https://127.0.0.1:9297/x"), "scheme, host and port"},
		{"query", with("AWS_ENDPOINT_URL=https://127.0.0.1:9297?x=1"), "scheme, host and port"},
		{"port mismatch", with("EMULATOR_PORT=9300"), "does not match"},
		{"no credentials file", without("AWS_SHARED_CREDENTIALS_FILE"), "AWS_SHARED_CREDENTIALS_FILE"},
		{"no CA bundle", without("AWS_CA_BUNDLE"), "AWS_CA_BUNDLE"},
		{"no region", without("AWS_REGION"), "AWS_REGION"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			// later entries win, as in os.Environ on most systems; duplicates only in "with" cases
			err := checkEmulatorEnv(dedupe(c.environ))
			switch {
			case c.wantErr == "" && err != nil:
				t.Fatalf("unexpected error: %v", err)
			case c.wantErr != "" && err == nil:
				t.Fatalf("expected an error containing %q, got none", c.wantErr)
			case c.wantErr != "" && !strings.Contains(err.Error(), c.wantErr):
				t.Fatalf("error %q does not contain %q", err, c.wantErr)
			}
		})
	}
}

// dedupe keeps the last value of each key (the test cases override AWS_ENDPOINT_URL by appending).
func dedupe(environ []string) []string {
	last := map[string]int{}
	for i, kv := range environ {
		k, _, _ := strings.Cut(kv, "=")
		last[strings.ToUpper(k)] = i
	}
	var out []string
	for i, kv := range environ {
		k, _, _ := strings.Cut(kv, "=")
		if last[strings.ToUpper(k)] == i {
			out = append(out, kv)
		}
	}
	return out
}

func TestAPIEnv(t *testing.T) {
	in := []string{
		"TABLE_NAME=t", "USER_POOL_ID=u", "ADMIN_POOL_ID=a", "IMAGE_BUCKET=b", "AWS_REGION=eu-central-1",
		"AWS_ENDPOINT_URL=https://127.0.0.1:9297", "AWS_CA_BUNDLE=/ca", "AWS_SHARED_CREDENTIALS_FILE=/c",
		"DYNAMODB_ENDPOINT=http://evil", "AWS_ACCESS_KEY_ID=real", "SECRET_THING=x", "PATH=/bin", "SystemRoot=C:\\Windows",
	}
	got := strings.Join(apiEnv(in, "1234"), "\n")
	for _, want := range []string{"PORT=1234", "TABLE_NAME=t", "USER_POOL_ID=u", "ADMIN_POOL_ID=a", "IMAGE_BUCKET=b", "AWS_CA_BUNDLE=/ca", "PATH=/bin", "SystemRoot=C:\\Windows"} {
		if !strings.Contains(got, want) {
			t.Errorf("API env lacks %q", want)
		}
	}
	for _, bad := range []string{"DYNAMODB_ENDPOINT", "AWS_ACCESS_KEY_ID", "SECRET_THING"} {
		if strings.Contains(got, bad) {
			t.Errorf("API env must not contain %q", bad)
		}
	}
}

func TestKnownGap(t *testing.T) {
	var buf bytes.Buffer
	// the check fails (emulator deviates): visible line, no failure
	msg := evalKnownGap("EG-1", "emulator does X", func() error { return errors.New("got 501") }, &buf)
	if msg != "" {
		t.Fatalf("a reproducing gap must not fail, got %q", msg)
	}
	if want := "KNOWN GAP EG-1: emulator does X (observed: got 501)\n"; buf.String() != want {
		t.Fatalf("output %q, want %q", buf.String(), want)
	}
	// the check passes (gap fixed): the entry must be removed
	buf.Reset()
	msg = evalKnownGap("EG-2", "old gap", func() error { return nil }, &buf)
	if !strings.Contains(msg, "EG-2") || !strings.Contains(msg, "remove") {
		t.Fatalf("a fixed gap must fail with a remove hint, got %q", msg)
	}
	if buf.Len() != 0 {
		t.Fatalf("a fixed gap prints no KNOWN GAP line, got %q", buf.String())
	}
}
