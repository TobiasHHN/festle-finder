// Command api is the PartyFinder HTTP backend (container image on Lambda via
// Lambda Web Adapter, or a plain local server).
package main

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	awsconfig "github.com/aws/aws-sdk-go-v2/config"

	"partyfinder/backend/internal/adminme"
	"partyfinder/backend/internal/event"
	"partyfinder/backend/internal/health"
	"partyfinder/backend/internal/me"
	"partyfinder/backend/internal/orgreq"
	"partyfinder/backend/internal/platform/apierr"
	"partyfinder/backend/internal/platform/cognito"
	"partyfinder/backend/internal/platform/config"
	"partyfinder/backend/internal/platform/ddb"
	"partyfinder/backend/internal/platform/logging"
	"partyfinder/backend/internal/platform/s3img"
	"partyfinder/backend/internal/platform/s3post"
	"partyfinder/backend/internal/profile"
	"partyfinder/backend/internal/upload"
)

func main() {
	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()
	if err := run(ctx, os.Getenv, os.Stdout); err != nil {
		fmt.Fprintln(os.Stderr, "error:", err)
		os.Exit(1)
	}
}

// listenAddr returns the server address. LISTEN_HOST is for local use only
// (e.g. 127.0.0.1) and must not be set on Lambda; by default the address is
// ":<port>", so the server binds all interfaces.
func listenAddr(cfg config.Config) string {
	return net.JoinHostPort(cfg.ListenHost, cfg.Port)
}

// run loads config, builds dependencies and serves until ctx is cancelled.
// Config and client errors are returned before any listener is opened.
func run(ctx context.Context, getenv func(string) string, stdout io.Writer) error {
	cfg, err := config.Load(getenv)
	if err != nil {
		return err
	}
	logger := logging.NewLogger(stdout)

	store, err := ddb.NewClient(ctx, cfg.TableName, cfg.DynamoDBEndpoint, cfg.AWSRegion)
	if err != nil {
		return fmt.Errorf("init dynamodb: %w", err)
	}

	groups, err := cognito.NewClient(ctx, cfg.AWSRegion, cfg.UserPoolID)
	if err != nil {
		return fmt.Errorf("init cognito: %w", err)
	}

	// One AWS config for the image features. Loading it makes no network call.
	var loadOpts []func(*awsconfig.LoadOptions) error
	if cfg.AWSRegion != "" {
		loadOpts = append(loadOpts, awsconfig.WithRegion(cfg.AWSRegion))
	}
	awsCfg, err := awsconfig.LoadDefaultConfig(ctx, loadOpts...)
	if err != nil {
		return fmt.Errorf("load aws config: %w", err)
	}
	region := cfg.AWSRegion
	if region == "" {
		region = awsCfg.Region
	}
	// An empty IMAGE_BUCKET or region does not stop the server: the presigner
	// then fails (ErrBucketNotConfigured / validation error), so only
	// POST /uploads returns 500, and image deletes are logged as warnings.
	creds := aws.NewCredentialsCache(awsCfg.Credentials)
	presigner := s3post.NewPresigner(cfg.ImageBucket, region, creds, time.Now, 5*time.Minute)
	images := s3img.NewClientFromConfig(awsCfg, cfg.ImageBucket)

	srv := &http.Server{
		Addr:              listenAddr(cfg),
		Handler:           newHandler(logger, store, groups, cfg.UserPoolID, cfg.AdminPoolID, presigner, images),
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       15 * time.Second,
		WriteTimeout:      30 * time.Second,
		IdleTimeout:       60 * time.Second,
	}

	errCh := make(chan error, 1)
	go func() { errCh <- srv.ListenAndServe() }()
	logger.Info("listening", slog.String("addr", srv.Addr))

	select {
	case err := <-errCh:
		return err
	case <-ctx.Done():
	}
	shutCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if err := srv.Shutdown(shutCtx); err != nil {
		return err
	}
	if err := <-errCh; err != nil && !errors.Is(err, http.ErrServerClosed) {
		return err
	}
	return nil
}

// newHandler wires all feature routes. store is passed to features that need
// persistence; adminPoolID lets them reject admin-pool tokens (empty disables).
// userPoolID and adminPoolID let /me and the organizer event routes (POST/PUT/DELETE
// /events, GET /me/events) check the token issuer (empty fails closed).
// groups adds approved organizers to the Cognito creator group (organizer
// requests, feature 008). presigner issues image upload forms (POST /uploads) and
// deleter removes S3 images when events are changed or deleted (feature 007).
func newHandler(logger *slog.Logger, store ddb.Store, groups orgreq.GroupAdder, userPoolID, adminPoolID string, presigner upload.Presigner, deleter event.ImageDeleter, extra ...func(*http.ServeMux)) http.Handler {
	mux := http.NewServeMux()
	health.Register(mux)
	me.Register(mux, userPoolID, adminPoolID)
	profile.Register(mux, store, adminPoolID)
	adminme.Register(mux, adminPoolID)
	event.Register(mux, store, userPoolID, adminPoolID, event.WithImageDeleter(deleter))
	upload.Register(mux, presigner, userPoolID, adminPoolID)
	orgreq.Register(mux, store, groups, userPoolID, adminPoolID)
	for _, f := range extra {
		f(mux)
	}
	return preflightOK(chain(logger, jsonFallbacks(mux)))
}

// preflightOK answers every OPTIONS request with 204 and an empty body before
// routing, auth or logging. API Gateway adds the CORS headers itself (it ignores
// backend CORS headers), but browsers only accept a 2xx preflight response.
func preflightOK(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		next.ServeHTTP(w, r)
	})
}

func chain(logger *slog.Logger, h http.Handler) http.Handler {
	return logging.Request(logger)(logging.Recover()(h))
}

// jsonFallbacks replaces ServeMux's plain-text 404/405 with the JSON error
// format, keeping the Allow header ServeMux computes for 405.
func jsonFallbacks(mux *http.ServeMux) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h, pattern := mux.Handler(r)
		if pattern != "" {
			mux.ServeHTTP(w, r)
			return
		}
		probe := &probeWriter{header: http.Header{}}
		h.ServeHTTP(probe, r)
		if probe.status == http.StatusMethodNotAllowed {
			if allow := probe.header.Get("Allow"); allow != "" {
				w.Header().Set("Allow", allow)
			}
			apierr.MethodNotAllowedHandler().ServeHTTP(w, r)
			return
		}
		if probe.status == http.StatusNotFound || probe.status == 0 {
			apierr.NotFoundHandler().ServeHTTP(w, r)
			return
		}
		// Other mux-generated responses (e.g. path-cleaning redirects).
		for k, v := range probe.header {
			w.Header()[k] = v
		}
		w.WriteHeader(probe.status)
	})
}

// probeWriter captures status and headers of ServeMux's built-in handlers.
type probeWriter struct {
	header http.Header
	status int
}

func (p *probeWriter) Header() http.Header         { return p.header }
func (p *probeWriter) WriteHeader(s int)           { p.status = s }
func (p *probeWriter) Write(b []byte) (int, error) { return len(b), nil }
