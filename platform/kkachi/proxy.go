package main

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"net/http/httputil"
	"net/url"
	"path"
	"slices"
	"strings"
	"time"

	"github.com/coreos/go-oidc/v3/oidc"
)

const (
	maxBody  = 10 << 20
	tooLarge = "the request body is larger than 10 MB"
)

type proxy struct {
	config   *Config
	verifier *oidc.IDTokenVerifier
	upstream *url.URL
	forward  http.Handler
	login    *login
	client   *http.Client
}

type claims struct {
	Type   string           `json:"typ"`
	Client string           `json:"azp"`
	User   string           `json:"preferred_username"`
	Realm  roles            `json:"realm_access"`
	Access map[string]roles `json:"resource_access"`
}

type roles struct {
	Roles []string `json:"roles"`
}

type denied struct {
	status int
	reason string
}

// remoteKeys는 서명이 틀린 것과 로그인 서버에서 공개 키를 받지 못한 것을 구분한다. oidc의 Verify는 두 오류를 같은 글로 바꾼다.
type remoteKeys struct{ oidc.KeySet }

type unreachableKey struct{}

func (k remoteKeys) VerifySignature(ctx context.Context, raw string) ([]byte, error) {
	payload, err := k.KeySet.VerifySignature(ctx, raw)
	if unreachable, ok := ctx.Value(unreachableKey{}).(*bool); ok && err != nil {
		*unreachable = strings.HasPrefix(err.Error(), "fetching keys")
	}
	return payload, err
}

// userKey는 토큰에서 읽은 사용자 이름을 요청에 담아 전달하는 키다.
type userKey struct{}

func newProxy(ctx context.Context, c *Config) http.Handler {
	upstream, _ := url.Parse(c.Upstream)
	client := &http.Client{Timeout: 5 * time.Second}
	p := &proxy{config: c, upstream: upstream, client: client}
	// 대상 확인은 azp로 한다. Keycloak의 기본 토큰에는 이 두 제품이 aud로 들어 있지 않다.
	keys := remoteKeys{oidc.NewRemoteKeySet(oidc.ClientContext(ctx, client), c.JWT.JWKS)}
	p.verifier = oidc.NewVerifier(c.JWT.Issuer, keys, &oidc.Config{SkipClientIDCheck: true})
	if c.Login != nil {
		p.login = newLogin(c, keys, client)
	}
	transport := http.DefaultTransport.(*http.Transport).Clone()
	transport.Proxy = nil // 같은 Pod의 제품만 부른다
	transport.ResponseHeaderTimeout = time.Minute
	p.forward = &httputil.ReverseProxy{
		Transport: transport,
		Rewrite: func(r *httputil.ProxyRequest) {
			r.SetURL(upstream)
			// Origin을 그대로 보내면 Apicurio가 자기 CORS 설정으로 한 번 더 판단해 거절한다.
			r.Out.Header.Del("Origin")
			// 세션 쿠키는 이 프록시만 읽는다. 제품의 기록에 남지 않게 한다.
			if c.Login != nil {
				r.Out.Header.Del("Cookie")
				// 화면의 언어를 정하는 쿠키만 넘긴다.
				if chosen, err := r.In.Cookie(localeCookie); err == nil {
					r.Out.AddCookie(&http.Cookie{Name: localeCookie, Value: chosen.Value})
				}
			}
			// 여기서 넣어야 클라이언트가 Connection 헤더에 이름을 적어 지우지 못한다.
			if name := c.UserHeader; name != "" {
				r.Out.Header.Del(name)
				if who, _ := r.In.Context().Value(userKey{}).(string); who != "" {
					r.Out.Header.Set(name, who)
				}
			}
		},
		ModifyResponse: func(r *http.Response) error {
			// CORS는 이 프록시만 답한다. 제품의 답과 겹치면 브라우저가 거절한다.
			for name := range r.Header {
				if strings.HasPrefix(name, "Access-Control-") {
					r.Header.Del(name)
				}
			}
			return nil
		},
		ErrorHandler: func(w http.ResponseWriter, r *http.Request, err error) {
			var large *http.MaxBytesError
			if errors.As(err, &large) {
				problem(w, http.StatusRequestEntityTooLarge, tooLarge)
				return
			}
			// 요청한 쪽이 먼저 끊은 것은 제품의 장애가 아니다.
			if errors.Is(err, context.Canceled) {
				w.WriteHeader(http.StatusBadGateway)
				return
			}
			slog.Error("cannot connect to the product", "error", err.Error())
			if p.login != nil && navigates(r) {
				page(w, r, http.StatusBadGateway, "notRunning", "")
				return
			}
			problem(w, http.StatusBadGateway, "cannot connect to the product")
		},
	}
	return p
}

func (p *proxy) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	switch r.URL.Path {
	case "/-/live":
		return
	case "/-/ready":
		p.ready(w, r)
		return
	}
	started, out := time.Now(), &recorder{ResponseWriter: w, status: http.StatusOK}
	who := p.handle(out, r)
	slog.Info("request", "method", r.Method, "path", r.URL.Path, "status", out.status, "who", who, "ms", time.Since(started).Milliseconds())
}

func (p *proxy) handle(w http.ResponseWriter, r *http.Request) string {
	if p.login != nil {
		switch r.URL.Path {
		case signedInPath:
			return p.signedIn(w, r)
		case logoutPath:
			p.login.logout(w, r)
			return ""
		}
	}
	if origin := r.Header.Get("Origin"); origin != "" {
		w.Header().Add("Vary", "Origin")
		if slices.Contains(p.config.Origins, origin) {
			w.Header().Set("Access-Control-Allow-Origin", origin)
			if r.Method == http.MethodOptions && r.Header.Get("Access-Control-Request-Method") != "" {
				w.Header().Set("Access-Control-Allow-Methods", "GET, HEAD, POST, PUT, PATCH, DELETE")
				w.Header().Set("Access-Control-Allow-Headers", r.Header.Get("Access-Control-Request-Headers"))
				w.Header().Set("Access-Control-Max-Age", "600")
				w.WriteHeader(http.StatusNoContent)
				return "preflight"
			}
		}
	}
	rule := p.match(r)
	who, no := p.authorize(r, rule)
	if no != nil {
		if rule != nil && rule.Access == "login" {
			p.login.refuse(w, r, who, no)
			return who
		}
		if no.status == http.StatusUnauthorized {
			w.Header().Set("WWW-Authenticate", "Bearer")
		}
		problem(w, no.status, no.reason)
		return who
	}
	if r.ContentLength > maxBody {
		problem(w, http.StatusRequestEntityTooLarge, tooLarge)
		return who
	}
	r.Body = http.MaxBytesReader(w, r.Body, maxBody)
	ctx := context.WithValue(r.Context(), userKey{}, who)
	p.forward.ServeHTTP(w, r.WithContext(ctx))
	return who
}

// authorize는 요청을 허용할지 정하고, 제품에 보낼 인증 정보를 r에 채운다.
func (p *proxy) authorize(r *http.Request, rule *Rule) (string, *denied) {
	if rule == nil || rule.Access == "deny" {
		return "", &denied{http.StatusForbidden, "this path is not open"}
	}
	if rule.Access == "public" {
		return "", nil
	}
	if rule.Access == "login" {
		return p.checkSession(r, rule)
	}
	return p.checkJWT(r, rule)
}

func (p *proxy) match(r *http.Request) *Rule {
	if !plain(r.URL) {
		return nil
	}
	for i, rule := range p.config.Rules {
		if len(rule.Methods) > 0 && !slices.Contains(rule.Methods, r.Method) {
			continue
		}
		if matches(rule.Path, r.URL.Path) {
			return &p.config.Rules[i]
		}
	}
	return nil
}

// 제품이 프록시와 다르게 읽을 수 있는 경로는 규칙을 피해 갈 수 있으므로 받지 않는다.
func plain(u *url.URL) bool {
	clean := path.Clean(u.Path)
	if strings.HasSuffix(u.Path, "/") && clean != "/" {
		clean += "/"
	}
	escaped := strings.ToLower(u.EscapedPath())
	return clean == u.Path && !strings.ContainsAny(u.Path, ";\\%") && !strings.Contains(escaped, "%2f") && !strings.Contains(escaped, "%00")
}

func matches(pattern, path string) bool {
	want, got := strings.Split(pattern, "/"), strings.Split(path, "/")
	for i, segment := range want {
		if segment == "**" {
			return true
		}
		if i >= len(got) || (segment != "*" && segment != got[i]) || (segment == "*" && got[i] == "") {
			return false
		}
	}
	return len(want) == len(got)
}

func (p *proxy) checkJWT(r *http.Request, rule *Rule) (string, *denied) {
	scheme, raw, _ := strings.Cut(r.Header.Get("Authorization"), " ")
	if !strings.EqualFold(scheme, "Bearer") {
		return "", &denied{http.StatusUnauthorized, "login is required"}
	}
	c, no := p.readToken(r.Context(), raw)
	if no != nil {
		return c.User, no
	}
	if (rule.Clients != nil && !slices.Contains(rule.Clients, c.Client)) || (rule.Roles != nil && !slices.ContainsFunc(rule.Roles, c.has)) {
		return c.User, &denied{http.StatusForbidden, "not permitted"}
	}
	return c.User, nil
}

// readToken은 접근 토큰이 이 서비스에서 쓸 수 있는 것인지 확인하고 내용을 읽는다.
func (p *proxy) readToken(ctx context.Context, raw string) (claims, *denied) {
	var c claims
	unreachable := false
	token, err := p.verifier.Verify(context.WithValue(ctx, unreachableKey{}, &unreachable), raw)
	if unreachable {
		slog.Error("could not read the keys of the login server", "error", err.Error())
		return c, &denied{http.StatusServiceUnavailable, "could not read the keys of the login server"}
	}
	if err != nil {
		var expired *oidc.TokenExpiredError
		if errors.As(err, &expired) {
			return c, &denied{http.StatusUnauthorized, "the login has expired"}
		}
		slog.Warn("could not verify the token", "error", err.Error())
		return c, &denied{http.StatusUnauthorized, "could not verify the token"}
	}
	if err := token.Claims(&c); err != nil {
		return c, &denied{http.StatusUnauthorized, "could not read the token"}
	}
	// 로그인 확인용 ID 토큰도 같은 키로 서명되므로 종류를 확인한다.
	if c.Type != "Bearer" || !slices.Contains(p.config.JWT.Clients, c.Client) {
		return c, &denied{http.StatusUnauthorized, "this token cannot be used for this service"}
	}
	return c, nil
}

func (c claims) has(role string) bool {
	if client, name, ok := strings.Cut(role, "/"); ok {
		return slices.Contains(c.Access[client].Roles, name)
	}
	return slices.Contains(c.Realm.Roles, role)
}

func (p *proxy) ready(w http.ResponseWriter, r *http.Request) {
	request, _ := http.NewRequestWithContext(r.Context(), http.MethodGet, p.upstream.JoinPath(p.config.Health).String(), nil)
	response, err := p.client.Do(request)
	if err != nil {
		problem(w, http.StatusServiceUnavailable, "the product is not ready yet")
		return
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusOK {
		problem(w, http.StatusServiceUnavailable, "the product is not ready yet")
	}
}

func problem(w http.ResponseWriter, status int, title string) {
	w.Header().Set("Content-Type", "application/problem+json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(map[string]any{"status": status, "title": title})
}

type recorder struct {
	http.ResponseWriter
	status int
}

func (r *recorder) WriteHeader(status int)      { r.status = status; r.ResponseWriter.WriteHeader(status) }
func (r *recorder) Unwrap() http.ResponseWriter { return r.ResponseWriter }
