package main

import (
	"context"
	"crypto/rand"
	"crypto/rsa"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"

	"github.com/go-jose/go-jose/v4"
	"github.com/go-jose/go-jose/v4/jwt"

	gateway "gitlab.example.com/commerce/platform/platform/runtime/go"
)

const issuer = "http://keycloak.test/realms/commerce"

type fixture struct {
	handler http.Handler
	key     *rsa.PrivateKey
	seen    *http.Request
	fetched int  // 공개 키를 요청한 횟수
	down    bool // 인증 서버가 멈춤
}

func setup(t *testing.T) *fixture {
	f := &fixture{}
	f.key, _ = rsa.GenerateKey(rand.Reader, 2048)
	jwks := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		f.fetched++
		if f.down {
			w.WriteHeader(http.StatusServiceUnavailable)
			return
		}
		_ = json.NewEncoder(w).Encode(jose.JSONWebKeySet{Keys: []jose.JSONWebKey{{Key: f.key.Public(), KeyID: "k", Algorithm: "RS256", Use: "sig"}}})
	}))
	service := httptest.NewServer(http.HandlerFunc(func(_ http.ResponseWriter, r *http.Request) {
		_, _ = io.Copy(io.Discard, r.Body)
		f.seen = r
	}))
	t.Cleanup(func() { jwks.Close(); service.Close() })
	config, err := load("config.yaml")
	if err != nil {
		t.Fatal(err)
	}
	config.Issuer, config.JWKS = issuer, jwks.URL
	for i := range config.Routes {
		u, _ := url.Parse(config.Routes[i].Upstream)
		config.Routes[i].Upstream = service.URL + u.Path
	}
	f.handler = gateway.Middleware("auth-gateway", newGateway(context.Background(), config, "temp-auth-gateway-key"))
	return f
}

func (f *fixture) token(change map[string]any) string {
	c := map[string]any{"iss": issuer, "aud": "storefront", "azp": "storefront-web", "member_id": "mem_1", "exp": time.Now().Add(time.Minute).Unix()}
	for name, value := range change {
		c[name] = value
	}
	signer, _ := jose.NewSigner(jose.SigningKey{Algorithm: jose.RS256, Key: jose.JSONWebKey{Key: f.key, KeyID: "k"}}, nil)
	raw, _ := jwt.Signed(signer).Claims(c).Serialize()
	return raw
}

func (f *fixture) call(method, target string, headers ...string) *httptest.ResponseRecorder {
	f.seen = nil
	r, w := httptest.NewRequest(method, "http://gateway.test/", nil), httptest.NewRecorder()
	u, err := url.Parse(target)
	if err != nil {
		panic(err)
	}
	r.URL = u
	for i := 0; i < len(headers); i += 2 {
		r.Header.Set(headers[i], headers[i+1])
	}
	f.handler.ServeHTTP(w, r)
	return w
}

func TestCustomer(t *testing.T) {
	f, other := setup(t), setup(t)
	const page = "/storefront/api/v1/my-page"
	for name, c := range map[string]struct {
		token string
		want  int
	}{
		"통과":        {f.token(nil), 200},
		"만료":        {f.token(map[string]any{"exp": time.Now().Add(-time.Hour).Unix()}), 401},
		"다른 발급자":    {f.token(map[string]any{"iss": "http://keycloak.test/realms/platform"}), 401},
		"단말의 토큰":    {f.token(map[string]any{"aud": "wms"}), 401},
		"ID 토큰":     {f.token(map[string]any{"aud": "storefront-web"}), 401},
		"회원 ID가 없음": {f.token(map[string]any{"member_id": nil}), 401},
		"다른 키로 서명":  {other.token(nil), 401},
		"JWT가 아님":   {"x", 401},
	} {
		if got := f.call("GET", page, "Authorization", "Bearer "+c.token).Code; got != c.want || (f.seen != nil) != (c.want == 200) {
			t.Errorf("%s: %d, 기대한 값 %d", name, got, c.want)
		}
	}
	if w := f.call("GET", page); w.Code != 401 || !strings.Contains(w.Body.String(), `"code":"UNAUTHENTICATED"`) {
		t.Errorf("토큰 없음: %d %s", w.Code, w.Body)
	}
}

func TestForwardedHeaders(t *testing.T) {
	f := setup(t)
	f.call("GET", "/storefront/api/v1/orders/%EC%A3%BC%EB%AC%B8?size=2&q=a%2Fb", "Authorization", "Bearer "+f.token(nil), "X-Member-Id", "mem_9", "X-Device-Id", "pda-1",
		"X-Service-Key", "temp-order-key", "Connection", "X-Member-Id, X-Service-Key", "Traceparent", "00-0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-01")
	h := f.seen.Header
	if h.Get("X-Member-Id") != "mem_1" || h.Get("X-Service-Key") != "temp-auth-gateway-key" || h.Get("X-Device-Id") != "" || h.Get("Authorization") != "" {
		t.Errorf("확인한 회원과 게이트웨이의 키만 보낸다: %v", h)
	}
	if parent := h.Get("Traceparent"); !strings.HasPrefix(parent, "00-0af7651916cd43dd8448eb211c80319c-") || strings.Contains(parent, "b7ad6b7169203331") {
		t.Errorf("추적은 이어지고 구간은 게이트웨이의 것이다: %q", parent)
	}
	if got := f.seen.RequestURI; got != "/api/v1/orders/%EC%A3%BC%EB%AC%B8?size=2&q=a%2Fb" {
		t.Errorf("경로의 앞부분만 바꾼다: %s", got)
	}
}

func TestPublic(t *testing.T) {
	f := setup(t)
	if got := f.call("GET", "/storefront/api/v1/search?q=a", "Authorization", "Bearer expired", "X-Member-Id", "mem_9").Code; got != 200 || f.seen.Header.Get("X-Member-Id") != "" || f.seen.Header.Get("Authorization") != "" {
		t.Errorf("공개 API는 토큰을 보지 않고 회원 ID도 보내지 않는다: %d", got)
	}
	for _, c := range [][2]string{{"POST", "/storefront/api/v1/search"}, {"GET", "/storefront/api/v1/search/more"}, {"GET", "/storefront/api/v1/members/me"}} {
		if got := f.call(c[0], c[1]).Code; got != 401 {
			t.Errorf("공개하지 않은 API: %v %d", c, got)
		}
	}
	if got := f.call("POST", "/display/graphql").Code; got != 200 || f.seen.URL.Path != "/graphql" {
		t.Errorf("전시: %d", got)
	}
	for _, path := range []string{"/", "/storefront/health", "/wms/actuator/health", "/display/health", "/display/graphql/x", "/order/api/v1/orders"} {
		if got := f.call("GET", path, "Authorization", "Bearer "+f.token(nil)).Code; got != 404 || f.seen != nil {
			t.Errorf("열지 않은 경로 %s: %d", path, got)
		}
	}
}

func TestDevice(t *testing.T) {
	f := setup(t)
	if f.call("POST", "/wms/api/v1/device-sessions"); f.seen == nil || f.seen.URL.Path != "/api/v1/device-sessions" {
		t.Error("단말 로그인은 토큰 없이 부른다")
	}
	f.call("GET", "/wms/api/v1/tasks", "Authorization", "Bearer "+f.token(map[string]any{"aud": "wms", "azp": "pda-07"}))
	if f.seen == nil || f.seen.Header.Get("X-Device-Id") != "pda-07" {
		t.Error("단말의 ID를 보낸다")
	}
	if w := f.call("GET", "/wms/api/v1/tasks", "Authorization", "Bearer "+f.token(nil)); w.Code != 401 || !strings.Contains(w.Body.String(), "SESSION_EXPIRED") {
		t.Errorf("고객의 토큰: %d %s", w.Code, w.Body)
	}
}

func TestTrickyPaths(t *testing.T) {
	f := setup(t)
	for _, path := range []string{"/wms/api/v1/device-sessions/../tasks", "/wms/api/v1/device-sessions/%2e%2e/tasks", "/wms/api/v1/..%2ftasks", "/wms/api/v1//tasks", "/wms/api/v1/tasks;/x", "/wms/api/v1/%252e%252e/actuator", "/wms/api/v1/..%5cactuator"} {
		if got := f.call("POST", path).Code; got != 400 || f.seen != nil {
			t.Errorf("%s: %d", path, got)
		}
	}
}

func TestConfigRejectsUnclearRules(t *testing.T) {
	token := &Token{Audience: "a", Claim: "sub", Header: "X-User"}
	for name, r := range map[string]Route{
		"모두 여는 규칙":       {Path: "/", Upstream: "http://a/", Token: token},
		"주소가 없음":         {Path: "/a/", Token: token},
		"끝의 /가 다름":       {Path: "/a/", Upstream: "http://a/b", Token: token},
		"조건이 없음":         {Path: "/a/", Upstream: "http://a/"},
		"aud가 없는 토큰":     {Path: "/a/", Upstream: "http://a/", Token: &Token{Claim: "sub", Header: "X-User"}},
		"메서드가 없는 공개 API": {Path: "/a/", Upstream: "http://a/", Public: []string{"/b"}},
	} {
		config := &Config{Listen: ":0", Issuer: issuer, JWKS: "http://jwks", Routes: []Route{r}}
		if config.check() == nil {
			t.Errorf("%s: 시작에 실패해야 한다", name)
		}
	}
}

func TestKeys(t *testing.T) {
	const page = "/storefront/api/v1/my-page"
	f, other := setup(t), setup(t)
	f.down = true
	// 토큰이 틀린 것이 아니므로 다시 로그인하라고 답하지 않는다.
	for _, target := range []string{page, "/wms/api/v1/tasks/1"} {
		if got := f.call("GET", target, "Authorization", "Bearer "+f.token(nil)); got.Code != 503 || strings.Contains(got.Body.String(), "SESSION_EXPIRED") {
			t.Errorf("인증 서버가 멈춤 %s: %d %s", target, got.Code, got.Body)
		}
	}
	f.down = false
	time.Sleep(keysRetry + 100*time.Millisecond)
	if got := f.call("GET", page, "Authorization", "Bearer "+f.token(nil)); got.Code != 200 {
		t.Fatalf("회복한 뒤: %d", got.Code)
	}
	f.fetched = 0
	for range 5 {
		if got := f.call("GET", page, "Authorization", "Bearer "+other.token(nil)); got.Code != 401 {
			t.Fatalf("모르는 키: %d", got.Code)
		}
	}
	if f.fetched != 0 {
		t.Errorf("모르는 키마다 인증 서버를 불렀다: %d", f.fetched)
	}
}

func TestEncodedPrefix(t *testing.T) {
	f := setup(t)
	for _, target := range []string{"/storefront/%61pi/v1/search", "/storefront/%61pi/v1/my-page"} {
		if got := f.call("GET", target, "Authorization", "Bearer "+f.token(nil)); got.Code != 404 || f.seen != nil {
			t.Errorf("%s: %d", target, got.Code)
		}
	}
}

func TestLargeBody(t *testing.T) {
	f := setup(t)
	server := httptest.NewServer(f.handler)
	defer server.Close()
	for size, want := range map[int]int{1 << 20: 200, maxBody + 1: 413} {
		response, err := http.Post(server.URL+"/storefront/api/v1/members", "application/json", strings.NewReader(strings.Repeat("a", size)))
		if err != nil {
			t.Fatal(err)
		}
		_ = response.Body.Close()
		if response.StatusCode != want {
			t.Errorf("%d바이트: %d", size, response.StatusCode)
		}
	}
}
