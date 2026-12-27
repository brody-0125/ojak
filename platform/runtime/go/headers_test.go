package gateway

import (
	"os"
	"strconv"
	"strings"
	"testing"
	"time"
)

// 네 언어가 같은 토큰을 만드는지 platform/test/header-vectors.tsv로 확인한다.
func TestSignTokenMatchesReference(t *testing.T) {
	content, err := os.ReadFile("../../test/header-vectors.tsv")
	if err != nil {
		t.Fatal(err)
	}
	for _, line := range strings.Split(strings.TrimSpace(string(content)), "\n") {
		c := strings.Split(line, "\t")
		ttl, _ := strconv.Atoi(c[5])
		now, _ := strconv.ParseInt(c[4], 10, 64)
		sign := SignRule{SaltEncoding: c[2], Algorithm: c[0], ExpiresInSeconds: ttl, Milliseconds: c[6] == "ms", Encoding: c[7], Message: c[8], Token: c[9]}
		if c[10] != "-" {
			sign.Claims = c[10]
		}
		got, err := signToken(sign, c[3], c[1], time.Unix(now, 0))
		if err != nil || got != c[11] {
			t.Errorf("%s: got %s (%v), want %s", c[0], got, err, c[11])
		}
	}
}

func TestSignTokenRejectsBadSalt(t *testing.T) {
	for _, c := range [][2]string{{"hex", "secret!"}, {"hex", "abc"}, {"hex", ""}, {"base64", "***"}, {"base64", "abc"}, {"base64", "ab=c"}, {"base64", ""}} {
		sign := SignRule{SaltEncoding: c[0], Algorithm: "hmac-sha256", Encoding: "hex", Message: "{account}", Token: "{signature}"}
		got, err := signToken(sign, "order", c[1], time.Unix(0, 0))
		if err == nil || (c[1] != "" && strings.Contains(err.Error(), c[1])) {
			t.Errorf("%v: got %q (%v)", c, got, err)
		}
	}
}
