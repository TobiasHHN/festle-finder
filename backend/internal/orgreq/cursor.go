package orgreq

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

// decodeCursor parses a cursor and checks it belongs to the given status list.
func decodeCursor(cursor, status string) (ddb.Item, error) {
	b, err := base64.RawURLEncoding.DecodeString(cursor)
	if err != nil {
		return nil, errCursor()
	}
	var m map[string]string
	if err := json.Unmarshal(b, &m); err != nil || len(m) != len(cursorKeys) {
		return nil, errCursor()
	}
	if m["GSI2PK"] != statusPK(status) || m["SK"] != skOrgReq {
		return nil, errCursor()
	}
	id := strings.TrimPrefix(m["PK"], "USER#")
	if id == "" || id == m["PK"] {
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
