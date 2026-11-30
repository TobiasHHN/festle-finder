package upload

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"

	"partyfinder/backend/internal/platform/apierr"
)

const (
	maxBodyBytes = 1024
	maxImageSize = 5 * 1024 * 1024
)

// extensions maps the allowed content types to the object key extension.
var extensions = map[string]string{
	"image/jpeg": "jpg",
	"image/png":  "png",
	"image/webp": "webp",
}

type request struct {
	ContentType string `json:"contentType"`
	Size        *int64 `json:"size"`
}

// decode reads the request body: exactly one JSON object, no unknown fields.
func decode(w http.ResponseWriter, r *http.Request) (request, *apierr.Error) {
	var in request
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxBodyBytes))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&in); err != nil {
		return request{}, apierr.Validation("invalid JSON body")
	}
	if _, err := dec.Token(); !errors.Is(err, io.EOF) {
		return request{}, apierr.Validation("invalid JSON body")
	}
	return in, nil
}

// validate checks content type and size, returning the key extension.
func validate(in request) (ext string, size int64, err *apierr.Error) {
	ext, ok := extensions[in.ContentType]
	if !ok {
		return "", 0, apierr.Validation("contentType must be image/jpeg, image/png or image/webp")
	}
	if in.Size == nil || *in.Size < 1 || *in.Size > maxImageSize {
		return "", 0, apierr.Validation("size must be between 1 and 5242880 bytes")
	}
	return ext, *in.Size, nil
}
