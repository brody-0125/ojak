package gateway

import (
	"os"
	"path/filepath"
	"testing"
)

func TestSecurity(t *testing.T) {
	notPEM := filepath.Join(t.TempDir(), "ca.pem")
	if err := os.WriteFile(notPEM, []byte("인증서가 아니다"), 0o600); err != nil {
		t.Fatal(err)
	}
	for name, c := range map[string]struct {
		env     map[string]string
		options int
		fails   bool
	}{
		"기본값은 PLAIN":    {options: 1},
		"SCRAM과 TLS":    {env: map[string]string{"KAFKA_SASL_MECHANISM": "scram-sha-512", "KAFKA_SSL": "true"}, options: 2},
		"모르는 방식":        {env: map[string]string{"KAFKA_SASL_MECHANISM": "gssapi"}, fails: true},
		"인증 없음":         {env: map[string]string{"KAFKA_SASL_MECHANISM": "none"}, options: 0},
		"인증 없이 TLS":     {env: map[string]string{"KAFKA_SASL_MECHANISM": "none", "KAFKA_SSL": "true"}, options: 1},
		"모르는 TLS 값":     {env: map[string]string{"KAFKA_SSL": "yes"}, fails: true},
		"인증서가 없는 CA 파일": {env: map[string]string{"KAFKA_CA_FILE": notPEM}, fails: true},
	} {
		t.Run(name, func(t *testing.T) {
			t.Setenv("KAFKA_PASSWORD", "secret")
			for k, v := range c.env {
				t.Setenv(k, v)
			}
			options, err := security("shipping")
			if (err != nil) != c.fails || len(options) != c.options {
				t.Errorf("옵션 %d개, 오류 %v", len(options), err)
			}
		})
	}
}
