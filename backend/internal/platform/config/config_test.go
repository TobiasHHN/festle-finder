package config

import "testing"

func TestLoad(t *testing.T) {
	tests := []struct {
		name    string
		env     map[string]string
		want    Config
		wantErr bool
	}{
		{"missing table", map[string]string{}, Config{}, true},
		{"blank table", map[string]string{"TABLE_NAME": "  "}, Config{}, true},
		{"defaults", map[string]string{"TABLE_NAME": "t"}, Config{TableName: "t", Port: "8080"}, false},
		{"all set", map[string]string{"TABLE_NAME": "t", "PORT": "9000", "DYNAMODB_ENDPOINT": "http://localhost:8000", "AWS_REGION": "eu-central-1"},
			Config{TableName: "t", Port: "9000", DynamoDBEndpoint: "http://localhost:8000", AWSRegion: "eu-central-1"}, false},
		{"admin pool set", map[string]string{"TABLE_NAME": "t", "ADMIN_POOL_ID": "eu-central-1_abc"},
			Config{TableName: "t", Port: "8080", AdminPoolID: "eu-central-1_abc"}, false},
		{"admin pool unset", map[string]string{"TABLE_NAME": "t"}, Config{TableName: "t", Port: "8080"}, false},
		{"admin pool whitespace", map[string]string{"TABLE_NAME": "t", "ADMIN_POOL_ID": "  \t "}, Config{TableName: "t", Port: "8080"}, false},
		{"user pool set", map[string]string{"TABLE_NAME": "t", "USER_POOL_ID": " eu-central-1_usr "},
			Config{TableName: "t", Port: "8080", UserPoolID: "eu-central-1_usr"}, false},
		{"user pool unset", map[string]string{"TABLE_NAME": "t"}, Config{TableName: "t", Port: "8080"}, false},
		{"user pool whitespace", map[string]string{"TABLE_NAME": "t", "USER_POOL_ID": " \t"}, Config{TableName: "t", Port: "8080"}, false},
		{"image bucket set", map[string]string{"TABLE_NAME": "t", "IMAGE_BUCKET": " img-bucket "},
			Config{TableName: "t", Port: "8080", ImageBucket: "img-bucket"}, false},
		{"image bucket unset", map[string]string{"TABLE_NAME": "t"}, Config{TableName: "t", Port: "8080"}, false},
		{"image bucket whitespace", map[string]string{"TABLE_NAME": "t", "IMAGE_BUCKET": " \t"}, Config{TableName: "t", Port: "8080"}, false},
		{"listen host unset", map[string]string{"TABLE_NAME": "t"}, Config{TableName: "t", Port: "8080", ListenHost: ""}, false},
		{"listen host loopback", map[string]string{"TABLE_NAME": "t", "LISTEN_HOST": " 127.0.0.1 "}, Config{TableName: "t", Port: "8080", ListenHost: "127.0.0.1"}, false},
		{"both pools set", map[string]string{"TABLE_NAME": "t", "USER_POOL_ID": "u", "ADMIN_POOL_ID": "a"},
			Config{TableName: "t", Port: "8080", UserPoolID: "u", AdminPoolID: "a"}, false},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got, err := Load(func(k string) string { return tt.env[k] })
			if (err != nil) != tt.wantErr {
				t.Fatalf("err = %v, wantErr %v", err, tt.wantErr)
			}
			if got != tt.want {
				t.Fatalf("got %+v, want %+v", got, tt.want)
			}
		})
	}
}
