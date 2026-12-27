package main

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

const portal = "http://localhost:3100"

type browser struct {
	*fixture
	jar    map[string]*http.Cookie
	nonce  string
	change func(map[string]any) // 로그인 서버가 주는 ID 토큰을 바꾼다
	roles  []string
	form   url.Values
}

func portalConfig(t *testing.T, f *fixture, token string) *Config {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		f.seen = r
		text, found := map[string]string{"/": "home", "/map/": "map", "/map.json": "{}", "/public.html": "open", "/teams/전시팀/": "team"}[r.URL.Path]
		if !found {
			w.WriteHeader(http.StatusNotFound)
		}
		w.Header().Set("Cache-Control", "private, no-cache")
		_, _ = w.Write([]byte(text))
	}))
	t.Cleanup(server.Close)
	return &Config{Listen: ":0", Upstream: server.URL, Health: "/healthz", JWT: JWT{Issuer: issuer, JWKS: f.jwt.JWKS, Clients: []string{"portal"}},
		Login: &Login{URL: portal, Client: "portal", Authorize: "http://keycloak.test/auth", Logout: "http://keycloak.test/logout", Token: token, Session: time.Hour, secret: "s", key: strings.Repeat("k", 32)},
		Rules: []Rule{{Path: "/public.html", Access: "public"}, {Path: "/**", Methods: []string{"GET", "HEAD"}, Access: "login", Roles: []string{"reader"}}}}
}

func open(t *testing.T) *browser {
	b := &browser{fixture: setup(t), jar: map[string]*http.Cookie{}, roles: []string{"reader", "other"}}
	keycloak := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_ = r.ParseForm()
		b.form = r.PostForm
		id := b.token(func(c map[string]any) {
			c["aud"], c["typ"], c["nonce"] = "portal", "ID", b.nonce
			if b.change != nil {
				b.change(c)
			}
		})
		access := b.token(func(c map[string]any) { c["realm_access"] = map[string]any{"roles": b.roles} })
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{"access_token": access, "id_token": id, "token_type": "Bearer"})
	}))
	t.Cleanup(keycloak.Close)
	config := portalConfig(t, b.fixture, keycloak.URL)
	if err := config.check(); err != nil {
		t.Fatal(err)
	}
	b.proxy = newProxy(context.Background(), config)
	return b
}

// visit은 주소창에 주소를 넣은 것처럼 요청하고 쿠키를 기억한다.
func (b *browser) visit(method, target string, headers ...string) *httptest.ResponseRecorder {
	var cookies []string
	for _, c := range b.jar {
		if strings.HasPrefix(target, c.Path) {
			cookies = append(cookies, c.Name+"="+c.Value)
		}
	}
	w := b.call(method, target, append([]string{"Sec-Fetch-Dest", "document", "Cookie", strings.Join(cookies, "; ")}, headers...)...)
	for _, c := range w.Result().Cookies() {
		if c.MaxAge < 0 {
			delete(b.jar, c.Name)
		} else {
			b.jar[c.Name] = c
		}
	}
	return w
}

// start는 페이지를 열어 로그인 화면으로 가고, 돌아올 주소를 만든다.
func (b *browser) start(t *testing.T, target string) string {
	w := b.visit("GET", target)
	to, _ := url.Parse(w.Header().Get("Location"))
	if w.Code != 302 || to.Host != "keycloak.test" || to.Query().Get("code_challenge_method") != "S256" || to.Query().Get("redirect_uri") != portal+signedInPath {
		t.Fatalf("로그인 화면으로 보낸다: %d %s", w.Code, to)
	}
	b.nonce = to.Query().Get("nonce")
	return signedInPath + "?code=c&state=" + to.Query().Get("state")
}

func TestLogin(t *testing.T) {
	b := open(t)
	w := b.visit("GET", b.start(t, "/map/?focus=order&view=messages"))
	if got := w.Header().Get("Location"); w.Code != 302 || got != portal+"/map/?focus=order&view=messages" {
		t.Fatalf("처음에 연 주소로 돌아온다: %d %s", w.Code, got)
	}
	if b.form.Get("code_verifier") == "" || b.form.Get("code") != "c" {
		t.Errorf("PKCE 값을 보낸다: %v", b.form)
	}
	if w := b.visit("GET", "/map/"); w.Code != 200 || w.Body.String() != "map" || w.Header().Get("Cache-Control") != "private, no-cache" {
		t.Errorf("로그인하면 화면을 받는다: %d %s", w.Code, w.Body)
	}
	if b.seen.Header.Get("Cookie") != "" {
		t.Errorf("세션 쿠키를 포털 서버에 넘기지 않는다: %v", b.seen.Header)
	}
	b.visit("GET", "/map/", "Cookie", "ojak-locale=ko; ojak-session="+b.jar["ojak-session"].Value+"; other=1")
	if got := b.seen.Header.Get("Cookie"); got != "ojak-locale=ko" {
		t.Errorf("언어 쿠키만 포털 서버에 넘긴다: %q", got)
	}
	c := b.jar["ojak-session"]
	if len(b.jar) != 1 || !c.HttpOnly || c.SameSite != http.SameSiteLaxMode {
		t.Errorf("세션 쿠키만 남는다: %v", b.jar)
	}
	if strings.Contains(c.Value, "dev") {
		t.Error("쿠키의 내용은 읽을 수 없다")
	}
}

func TestLongAddress(t *testing.T) {
	b := open(t)
	back := b.start(t, "/map/?filter="+strings.Repeat("a", 5000))
	for _, c := range b.jar {
		if len(c.Name)+len(c.Value) > 4096 {
			t.Errorf("브라우저가 저장하지 않는 크기의 쿠키: %d", len(c.Value))
		}
	}
	if got := b.visit("GET", back).Header().Get("Location"); got != portal+"/map/" {
		t.Errorf("조건을 빼고 같은 화면으로 돌아온다: %s", got)
	}
}

func TestTwoTabsLogInTogether(t *testing.T) {
	b := open(t)
	first := b.start(t, "/map/")
	nonce := b.nonce
	second := b.start(t, "/")
	if got := b.visit("GET", second).Header().Get("Location"); got != portal+"/" {
		t.Errorf("둘째 탭: %s", got)
	}
	b.nonce = nonce
	if got := b.visit("GET", first).Header().Get("Location"); got != portal+"/map/" {
		t.Errorf("첫째 탭: %s", got)
	}
}

func TestLoginRefused(t *testing.T) {
	for name, c := range map[string]struct {
		query  string
		change func(map[string]any)
		want   int
	}{
		"다른 사람이 만든 state": {"code=c&state=other", nil, 400},
		"취소한 로그인":         {"error=access_denied&state=", nil, 403},
		"다른 로그인의 ID 토큰":   {"code=c&state=", func(c map[string]any) { c["nonce"] = "other" }, 502},
		"다른 클라이언트의 ID 토큰": {"code=c&state=", func(c map[string]any) { c["aud"] = "other" }, 502},
		"다른 발급자의 ID 토큰":   {"code=c&state=", func(c map[string]any) { c["iss"] = "http://evil.test" }, 502},
		"시간이 지난 ID 토큰":    {"code=c&state=", func(c map[string]any) { c["exp"] = time.Now().Add(-time.Hour).Unix() }, 502},
	} {
		b := open(t)
		b.change = c.change
		back, _ := url.Parse(b.start(t, "/"))
		query := c.query
		if strings.HasSuffix(query, "state=") {
			query += back.Query().Get("state")
		}
		if got := b.visit("GET", signedInPath+"?"+query).Code; got != c.want || b.jar["ojak-session"] != nil {
			t.Errorf("%s: %d, 기대한 값 %d", name, got, c.want)
		}
	}
	b := open(t)
	back := b.start(t, "/")
	b.visit("GET", back)
	if got := b.visit("GET", back).Code; got != 400 {
		t.Errorf("돌아온 주소를 다시 쓸 수 없다: %d", got)
	}
}

func TestWithoutSession(t *testing.T) {
	b := open(t)
	for name, c := range map[string]struct {
		method, dest string
		want         int
	}{
		"스크립트의 요청": {"GET", "empty", 401}, "틀 안의 화면": {"GET", "iframe", 401}, "이미지": {"GET", "image", 401},
	} {
		if w := b.visit(c.method, "/map.json", "Sec-Fetch-Dest", c.dest); w.Code != c.want || len(b.jar) != 0 {
			t.Errorf("%s: %d", name, w.Code)
		}
	}
	if w := b.visit("GET", "/public.html"); w.Code != 200 {
		t.Errorf("공개한 화면: %d", w.Code)
	}
	if w := b.visit("GET", "/", "Authorization", "Bearer "+b.token(func(c map[string]any) { c["realm_access"] = map[string]any{"roles": []string{"reader"}} })); w.Code != 302 {
		t.Errorf("토큰으로는 페이지를 열지 못한다: %d", w.Code)
	}
	for _, path := range []string{"//evil.test/", "/\\evil.test", "/%2fevil.test"} {
		if w := b.visit("GET", path); w.Code != 403 {
			t.Errorf("%s: %d %s", path, w.Code, w.Header().Get("Location"))
		}
	}
}

func TestForgedSession(t *testing.T) {
	b := open(t)
	b.start(t, "/")
	for name, c := range b.jar {
		b.jar = map[string]*http.Cookie{"ojak-session": {Name: "ojak-session", Value: c.Value, Path: "/"}}
		if got := b.visit("GET", "/", "Sec-Fetch-Dest", "empty").Code; got != 401 {
			t.Errorf("%s의 값을 세션으로 쓸 수 없다: %d", name, got)
		}
		break
	}
	l, w := b.proxy.(*proxy).login, httptest.NewRecorder()
	l.set(w, l.session, "/", session{User: "dev", Roles: []string{"reader"}, Until: time.Now().Add(-time.Second)}, time.Hour)
	b.jar = map[string]*http.Cookie{l.session: w.Result().Cookies()[0]}
	if got := b.visit("GET", "/", "Sec-Fetch-Dest", "empty").Code; got != 401 {
		t.Errorf("시간이 지난 세션: %d", got)
	}
}

func TestNoRole(t *testing.T) {
	b := open(t)
	b.roles = []string{"other"}
	b.change = nil
	b.visit("GET", b.start(t, "/"))
	if w := b.visit("GET", "/"); w.Code != 403 || !strings.Contains(w.Body.String(), "The account dev") {
		t.Errorf("이유를 보여 주고 로그인을 되풀이하지 않는다: %d %s", w.Code, w.Body)
	}
	if w := b.visit("GET", "/map.json", "Sec-Fetch-Dest", "empty"); w.Code != 403 {
		t.Errorf("데이터도 받지 못한다: %d", w.Code)
	}
}

func TestLogout(t *testing.T) {
	b := open(t)
	b.visit("GET", b.start(t, "/"))
	for _, c := range [][2]string{{"GET", portal}, {"POST", "http://evil.test"}, {"POST", ""}} {
		if w := b.visit(c[0], logoutPath, "Origin", c[1]); w.Code != 403 || b.jar["ojak-session"] == nil {
			t.Errorf("%v: %d", c, w.Code)
		}
	}
	w := b.visit("POST", logoutPath, "Origin", portal)
	if !strings.HasPrefix(w.Header().Get("Location"), "http://keycloak.test/logout?client_id=portal&") || b.jar["ojak-session"] != nil {
		t.Errorf("세션을 지우고 로그인 서버로 보낸다: %d %s", w.Code, w.Header().Get("Location"))
	}
}

func TestPortalServer(t *testing.T) {
	b := open(t)
	b.visit("GET", b.start(t, "/"))
	for path, want := range map[string]int{"/": 200, "/teams/%EC%A0%84%EC%8B%9C%ED%8C%80/": 200, "/none": 404} {
		if w := b.visit("GET", path); w.Code != want {
			t.Errorf("%s: %d, 기대한 값 %d", path, w.Code, want)
		}
	}
	if got := b.visit("HEAD", "/").Code; got != 200 {
		t.Errorf("HEAD: %d", got)
	}
	// 다른 사이트가 로그인한 사람의 쿠키로 보낸 쓰기 요청은 넘기지 않는다.
	for _, method := range []string{"POST", "PUT", "DELETE"} {
		if got := b.visit(method, "/").Code; got != 403 {
			t.Errorf("%s: %d", method, got)
		}
	}
	b.proxy.(*proxy).config.Upstream = "http://127.0.0.1:1"
	b.proxy = newProxy(context.Background(), b.proxy.(*proxy).config)
	if w := b.visit("GET", "/"); w.Code != 502 || !strings.Contains(w.Body.String(), "The portal is not running") {
		t.Errorf("서버가 멈추면 사람이 읽을 화면을 보여 준다: %d %s", w.Code, w.Body)
	}
	if w := b.visit("GET", "/map.json", "Sec-Fetch-Dest", "empty"); w.Code != 502 || !strings.HasPrefix(w.Header().Get("Content-Type"), "application/problem+json") {
		t.Errorf("스크립트의 요청: %d %s", w.Code, w.Body)
	}
}

func TestSecureCookie(t *testing.T) {
	b := open(t)
	config := portalConfig(t, b.fixture, "http://keycloak.test/token")
	config.Login.URL = "https://portal.example.com"
	l, w := newProxy(context.Background(), config).(*proxy).login, httptest.NewRecorder()
	l.set(w, l.session, "/", session{}, time.Hour)
	if c := w.Result().Cookies()[0]; c.Name != "__Host-ojak-session" || !c.Secure {
		t.Errorf("https에서는 이 주소에만 묶인 쿠키를 쓴다: %v", c)
	}
}

func TestLoginConfig(t *testing.T) {
	f := setup(t)
	for name, change := range map[string]func(*Config){
		"쓰기 요청을 받는 규칙":    func(c *Config) { c.Rules[1].Methods = []string{"GET", "POST"} },
		"메서드를 적지 않은 규칙":   func(c *Config) { c.Rules[1].Methods = nil },
		"짧은 키":            func(c *Config) { c.Login.key = "short" },
		"비밀 값 없음":         func(c *Config) { c.Login.secret = "" },
		"https가 아닌 주소":    func(c *Config) { c.Login.URL = "http://portal.example.com" },
		"경로가 있는 주소":       func(c *Config) { c.Login.URL = portal + "/a" },
		"로그인 설정이 없음":      func(c *Config) { c.Login = nil },
		"세션 시간이 없음":       func(c *Config) { c.Login.Session = 0 },
		"허용하지 않은 클라이언트":   func(c *Config) { c.JWT.Clients = []string{"other"} },
		"login에 클라이언트 제한": func(c *Config) { c.Rules[1].Clients = []string{"portal"} },
	} {
		config := portalConfig(t, f, "http://keycloak.test/token")
		if config.check() != nil {
			t.Fatal("기본 설정은 맞다")
		}
		if change(config); config.check() == nil {
			t.Errorf("%s: 시작에 실패해야 한다", name)
		}
	}
}

// 저장소에 있는 설정 파일이 시작 검사를 통과하는지 본다.
func TestConfigFiles(t *testing.T) {
	t.Setenv("LOGIN_CLIENT_SECRET", "s")
	t.Setenv("SESSION_KEY", strings.Repeat("k", 32))
	names, _ := filepath.Glob("../auth/*.yaml")
	for _, name := range names {
		if filepath.Base(name) == "kustomization.yaml" {
			continue
		}
		if _, err := load(name); err != nil {
			t.Errorf("%s: %v", name, err)
		}
	}
}

func TestNoticeLanguage(t *testing.T) {
	for name, c := range map[string]struct{ cookie, accept, want string }{
		"고른 언어가 먼저다":       {"ojak-locale=ko", "en", "ko"},
		"브라우저의 언어":         {"", "ko-KR,ko;q=0.9,en;q=0.8", "ko"},
		"없는 언어는 영어로 답한다":   {"ojak-locale=xx", "fr", "en"},
		"아무것도 보내지 않으면 영어다": {"", "", "en"},
	} {
		w := open(t).visit("GET", signedInPath+"?state=none", "Cookie", c.cookie, "Accept-Language", c.accept)
		if !strings.Contains(w.Body.String(), `<html lang="`+c.want+`">`) || !strings.Contains(w.Body.String(), locales[c.want].Notices["tooLong"].Title) {
			t.Errorf("%s: %s", name, w.Body)
		}
	}
	for locale, m := range locales {
		if len(m.Notices) != len(locales[defaultLocale].Notices) || m.OpenPortal == "" || m.Another == "" {
			t.Errorf("%s: 빠진 문구가 있다", locale)
		}
		for name, one := range m.Notices {
			if base, ok := locales[defaultLocale].Notices[name]; !ok || one.Title == "" || one.Text == "" || strings.Contains(one.Text, "{name}") != strings.Contains(base.Text, "{name}") {
				t.Errorf("%s의 %s: 영어 파일과 다르다", locale, name)
			}
		}
	}
}
