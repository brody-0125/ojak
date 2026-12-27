package main

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/rsa"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"testing"
	"time"

	"github.com/go-jose/go-jose/v4"
	"github.com/go-jose/go-jose/v4/jwt"
)

const issuer = "http://keycloak.test/realms/platform"

type fixture struct {
	jwt   JWT
	proxy http.Handler
	key   *rsa.PrivateKey
	seen  *http.Request
	// 로그인 서버가 공개 키를 주지 않는다
	keysDown bool
}

func setup(t *testing.T) *fixture {
	f := &fixture{}
	f.key, _ = rsa.GenerateKey(rand.Reader, 2048)
	jwks := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		if f.keysDown {
			w.WriteHeader(http.StatusBadGateway)
			return
		}
		_ = json.NewEncoder(w).Encode(jose.JSONWebKeySet{Keys: []jose.JSONWebKey{{Key: f.key.Public(), KeyID: "k", Algorithm: "RS256", Use: "sig"}}})
	}))
	product := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		f.seen = r
		_, _ = io.Copy(io.Discard, r.Body)
		w.Header().Set("Access-Control-Allow-Origin", "*")
	}))
	t.Cleanup(func() { jwks.Close(); product.Close() })
	config := &Config{Listen: ":0", Upstream: product.URL, Health: "/health", Origins: []string{"http://portal.test"}, UserHeader: "X-Ojak-User",
		JWT: JWT{Issuer: issuer, JWKS: jwks.URL, Clients: []string{"portal", "proposer"}},
		Rules: []Rule{
			{Path: "/groups/**", Methods: []string{"GET"}, Access: "jwt"},
			{Path: "/groups/proposals/artifacts", Methods: []string{"POST"}, Access: "jwt"},
			{Path: "/groups/**", Access: "jwt", Clients: []string{"portal"}},
			{Path: "/mcp", Access: "jwt", Roles: []string{"reader", "writer"}},
			{Path: "/api/**", Access: "jwt", Roles: []string{"seopdari/user"}},
			{Path: "/rest/**", Access: "public"},
		}}
	if err := config.check(); err != nil {
		t.Fatal(err)
	}
	f.jwt = config.JWT
	f.proxy = newProxy(context.Background(), config)
	return f
}

func (f *fixture) token(change func(map[string]any)) string {
	c := map[string]any{"iss": issuer, "aud": "account", "typ": "Bearer", "azp": "portal", "preferred_username": "dev", "exp": time.Now().Add(time.Minute).Unix(),
		"resource_access": map[string]any{"seopdari": map[string]any{"roles": []string{"user"}}}}
	if change != nil {
		change(c)
	}
	signer, _ := jose.NewSigner(jose.SigningKey{Algorithm: jose.RS256, Key: jose.JSONWebKey{Key: f.key, KeyID: "k"}}, nil)
	raw, _ := jwt.Signed(signer).Claims(c).Serialize()
	return raw
}

func (f *fixture) call(method, target string, headers ...string) *httptest.ResponseRecorder {
	f.seen = nil
	r, w := httptest.NewRequest(method, "http://proxy.test/", nil), httptest.NewRecorder()
	u, err := url.ParseRequestURI(target)
	if err != nil {
		panic(err)
	}
	r.URL = u
	for i := 0; i < len(headers); i += 2 {
		r.Header.Set(headers[i], headers[i+1])
	}
	f.proxy.ServeHTTP(w, r)
	return w
}

func TestJWT(t *testing.T) {
	f := setup(t)
	other := setup(t)
	set := func(name string, value any) string { return f.token(func(c map[string]any) { c[name] = value }) }
	for name, c := range map[string]struct {
		path, token string
		want        int
	}{
		"통과":           {"/api/tests", f.token(nil), 200},
		"역할이 필요 없는 경로": {"/groups/a", set("resource_access", nil), 200},
		"역할 없음":        {"/api/tests", set("resource_access", nil), 403},
		"만료":           {"/api/tests", set("exp", time.Now().Add(-time.Hour).Unix()), 401},
		"다른 발급자":       {"/api/tests", set("iss", "http://other"), 401},
		"다른 클라이언트":     {"/api/tests", set("azp", "other"), 401},
		"ID 토큰":        {"/api/tests", set("typ", "ID"), 401},
		"다른 키로 서명":     {"/api/tests", other.token(nil), 401},
		"JWT가 아님":      {"/api/tests", "x", 401},
		"규칙에 없는 경로":    {"/", f.token(nil), 403},
	} {
		if got := f.call("GET", c.path, "Authorization", "Bearer "+c.token).Code; got != c.want || (f.seen != nil) != (c.want == 200) {
			t.Errorf("%s: %d, 기대한 값 %d", name, got, c.want)
		}
	}
	if got := f.call("POST", "/api/tests").Code; got != 401 {
		t.Errorf("토큰 없음: %d", got)
	}
	if got := f.call("GET", "/groups/a", "Authorization", "Basic aW1wb3J0ZXI6c2VjcmV0").Code; got != 401 {
		t.Errorf("Basic으로는 들어올 수 없다: %d", got)
	}
}

func TestUserHeader(t *testing.T) {
	f := setup(t)
	f.call("GET", "/api/tests", "Authorization", "Bearer "+f.token(nil), "X-Ojak-User", "admin")
	if got := f.seen.Header.Values("X-Ojak-User"); len(got) != 1 || got[0] != "dev" {
		t.Errorf("토큰의 사용자만 보낸다: %v", got)
	}
	f.call("GET", "/api/tests", "Authorization", "Bearer "+f.token(nil), "Connection", "X-Ojak-User")
	if got := f.seen.Header.Get("X-Ojak-User"); got != "dev" {
		t.Errorf("Connection 헤더로 사용자 이름을 지우지 못한다: %q", got)
	}
	f.call("GET", "/rest/a", "X-Ojak-User", "admin")
	if got := f.seen.Header.Get("X-Ojak-User"); got != "" {
		t.Errorf("로그인하지 않은 요청이 보낸 이름은 버린다: %q", got)
	}
}

func TestTrickyPaths(t *testing.T) {
	f := setup(t)
	for _, path := range []string{"/rest/../api/tests", "/rest/%2e%2e/api/tests", "/rest/..%2fapi/tests", "/rest//api/tests", "/rest/..;/api/tests", "/rest/%252e%252e/api/tests", "/rest/..%5capi/tests"} {
		if got := f.call("POST", path).Code; got != 403 || f.seen != nil {
			t.Errorf("%s: %d", path, got)
		}
	}
	if got := f.call("GET", "/rest/%EC%A3%BC%EB%AC%B8+API/1.0/orders").Code; got != 200 {
		t.Errorf("한글 경로: %d", got)
	}
}

func TestCORS(t *testing.T) {
	f := setup(t)
	w := f.call("OPTIONS", "/api/tests", "Origin", "http://portal.test", "Access-Control-Request-Method", "POST", "Access-Control-Request-Headers", "authorization")
	if w.Code != 204 || w.Header().Get("Access-Control-Allow-Headers") != "authorization" || f.seen != nil {
		t.Errorf("사전 확인: %d %v", w.Code, w.Header())
	}
	if got := f.call("GET", "/rest/a", "Origin", "http://portal.test").Header().Values("Access-Control-Allow-Origin"); len(got) != 1 || got[0] != "http://portal.test" {
		t.Errorf("포털: %v", got)
	}
	if got := f.seen.Header.Get("Origin"); got != "" {
		t.Errorf("제품에는 Origin을 보내지 않는다: %v", got)
	}
	if got := f.call("GET", "/rest/a", "Origin", "http://evil.test").Header().Get("Access-Control-Allow-Origin"); got != "" {
		t.Errorf("다른 주소: %v", got)
	}
}

func TestRolesAndClients(t *testing.T) {
	f := setup(t)
	as := func(client string, roles ...string) string {
		return f.token(func(c map[string]any) { c["azp"], c["realm_access"] = client, map[string]any{"roles": roles} })
	}
	for name, c := range map[string]struct {
		method, path, token string
		want                int
	}{
		"역할이 하나도 없음":       {"POST", "/mcp", as("portal"), 403},
		"상관없는 역할":          {"POST", "/mcp", as("portal", "other"), 403},
		"첫 번째 역할":          {"POST", "/mcp", as("portal", "reader"), 200},
		"두 번째 역할":          {"POST", "/mcp", as("portal", "writer"), 200},
		"제안 계정이 읽기":        {"GET", "/groups/commerce/artifacts", as("proposer", "writer"), 200},
		"제안 계정이 제안 등록":     {"POST", "/groups/proposals/artifacts", as("proposer", "writer"), 200},
		"제안 계정이 계약 등록":     {"POST", "/groups/commerce/artifacts", as("proposer", "writer"), 403},
		"제안 계정이 제안 그룹을 삭제": {"DELETE", "/groups/proposals", as("proposer", "writer"), 403},
		"다른 클라이언트의 계약 등록":  {"POST", "/groups/commerce/artifacts", as("portal", "writer"), 200},
		"경로를 꼬아 다른 그룹에 등록": {"POST", "/groups/proposals/artifacts/../../commerce/artifacts", as("proposer", "writer"), 403},
		"빗금을 숨겨 다른 그룹에 등록": {"POST", "/groups/proposals%2f..%2fcommerce/artifacts", as("proposer", "writer"), 403},
	} {
		if got := f.call(c.method, c.path, "Authorization", "Bearer "+c.token).Code; got != c.want || (f.seen != nil) != (c.want == 200) {
			t.Errorf("%s: %d, 기대한 값 %d", name, got, c.want)
		}
	}
}

func TestConfigRejectsUnclearRules(t *testing.T) {
	for name, rule := range map[string]Rule{
		"빈 역할 목록":      {Path: "/a", Access: "jwt", Roles: []string{}},
		"빈 클라이언트 목록":   {Path: "/a", Access: "jwt", Clients: []string{}},
		"모르는 클라이언트":    {Path: "/a", Access: "jwt", Clients: []string{"typo"}},
		"공개 경로에 역할 제한": {Path: "/a", Access: "public", Roles: []string{"reader"}},
	} {
		config := &Config{Listen: ":0", Upstream: "http://product", Health: "/health", JWT: JWT{Issuer: issuer, JWKS: "http://jwks", Clients: []string{"portal"}}, Rules: []Rule{rule}}
		if config.check() == nil {
			t.Errorf("%s: 시작에 실패해야 한다", name)
		}
	}
}

func TestLoginServerDown(t *testing.T) {
	f := setup(t)
	f.keysDown = true
	if w := f.call("GET", "/groups/a", "Authorization", "Bearer "+f.token(nil)); w.Code != http.StatusServiceUnavailable || w.Header().Get("WWW-Authenticate") != "" {
		t.Errorf("다시 로그인하라고 하지 않는다: %d %s", w.Code, w.Body)
	}
	f.keysDown = false
	if w := f.call("GET", "/groups/a", "Authorization", "bearer "+f.token(nil)); w.Code != http.StatusOK {
		t.Errorf("키를 받을 수 있으면 다시 확인한다. 인증 방식의 이름은 대소문자를 가리지 않는다: %d %s", w.Code, w.Body)
	}
	other, _ := rsa.GenerateKey(rand.Reader, 2048)
	f.key = other
	if w := f.call("GET", "/groups/a", "Authorization", "Bearer "+f.token(func(c map[string]any) { c["iss"] = "http://other.test" })); w.Code != http.StatusUnauthorized {
		t.Errorf("틀린 토큰은 401로 답한다: %d", w.Code)
	}
}

// 길이를 적지 않고 보낸 본문은 제품에 보내는 도중에 한도를 넘는다.
func TestLargeBody(t *testing.T) {
	f := setup(t)
	server := httptest.NewServer(f.proxy)
	defer server.Close()
	for name, body := range map[string]io.Reader{"길이를 적음": bytes.NewReader(make([]byte, maxBody+1)), "길이를 적지 않음": io.LimitReader(rand.Reader, maxBody+1)} {
		request, _ := http.NewRequest("POST", server.URL+"/groups/a", body)
		request.Header.Set("Authorization", "Bearer "+f.token(nil))
		response, err := http.DefaultClient.Do(request)
		if err != nil {
			t.Fatal(name, err)
		}
		_ = response.Body.Close()
		if response.StatusCode != http.StatusRequestEntityTooLarge {
			t.Errorf("%s: %d", name, response.StatusCode)
		}
	}
}
