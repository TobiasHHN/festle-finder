// Package config loads runtime configuration from environment variables.
package config

import (
	"errors"
	"strings"
)

// Config holds the backend runtime configuration.
type Config struct {
	TableName string
	Port      string
	// ListenHost is the optional bind host (LISTEN_HOST). Local use only, e.g.
	// 127.0.0.1; must not be set on Lambda. Empty binds all interfaces.
	ListenHost       string
	DynamoDBEndpoint string
	AWSRegion        string
	AdminPoolID      string // optional; empty when unset
	UserPoolID       string // optional; empty when unset
	ImageBucket      string // optional; empty when unset
}

// Load reads configuration using getenv (e.g. os.Getenv).
func Load(getenv func(string) string) (Config, error) {
	c := Config{
		TableName:        strings.TrimSpace(getenv("TABLE_NAME")),
		Port:             strings.TrimSpace(getenv("PORT")),
		ListenHost:       strings.TrimSpace(getenv("LISTEN_HOST")),
		DynamoDBEndpoint: strings.TrimSpace(getenv("DYNAMODB_ENDPOINT")),
		AWSRegion:        strings.TrimSpace(getenv("AWS_REGION")),
		AdminPoolID:      strings.TrimSpace(getenv("ADMIN_POOL_ID")),
		UserPoolID:       strings.TrimSpace(getenv("USER_POOL_ID")),
		ImageBucket:      strings.TrimSpace(getenv("IMAGE_BUCKET")),
	}
	if c.TableName == "" {
		return Config{}, errors.New("config: required environment variable TABLE_NAME is not set")
	}
	if c.Port == "" {
		c.Port = "8080"
	}
	return c, nil
}
