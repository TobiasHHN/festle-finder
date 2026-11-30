package event

import (
	"encoding/base64"
	"encoding/json"
	"strings"

	"github.com/aws/aws-sdk-go-v2/service/dynamodb/types"

	"partyfinder/backend/internal/platform/apierr"
	"partyfinder/backend/internal/platform/ddb"
)

var cursorKeys = []string{"PK", "SK", "GSI2PK", "GSI2SK"}

func errCursor() *apierr.Error { return apierr.Validation("cursor: invalid") }

// encodeCursor turns a DynamoDB LastKey into an opaque cursor string.
func encodeCursor(lastKey ddb.Item) (string, error) {
	m := map[string]string{}
	for _, k := range cursorKeys {
		v, ok := lastKey[k].(*types.AttributeValueMemberS)
		if !ok {
			return "", apierr.Internal("unexpected last key")
		}
		m[k] = v.Value
	}
	b, err := json.Marshal(m)
	if err != nil {
		return "", err
	}
	return base64.RawURLEncoding.EncodeToString(b), nil
}

// decodeCursor parses a cursor and checks it belongs to the organizer sub.
func decodeCursor(cursor, sub string) (ddb.Item, error) {
	b, err := base64.RawURLEncoding.DecodeString(cursor)
	if err != nil {
		return nil, errCursor()
	}
	var m map[string]string
	if err := json.Unmarshal(b, &m); err != nil || len(m) != len(cursorKeys) {
		return nil, errCursor()
	}
	if m["GSI2PK"] != orgPK(sub) {
		return nil, errCursor()
	}
	id := strings.TrimPrefix(m["PK"], "EVENT#")
	if id == "" || id == m["PK"] || m["SK"] != "META" {
		return nil, errCursor()
	}
	i := strings.LastIndex(m["GSI2SK"], "#")
	if i < 1 || m["GSI2SK"][i+1:] != id {
		return nil, errCursor()
	}
	out := ddb.Item{}
	for _, k := range cursorKeys {
		v, ok := m[k]
		if !ok || v == "" {
			return nil, errCursor()
		}
		out[k] = &types.AttributeValueMemberS{Value: v}
	}
	return out, nil
}
