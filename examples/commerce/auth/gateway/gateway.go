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
	"strings"
	"time"

	"github.com/coreos/go-oidc/v3/oidc"

	gateway "gitlab.example.com/commerce/platform/platform/runtime/go"
)

const (
	serviceKey = "X-Service-Key"
	maxBody    = 10 << 20
)

// userKey는 토큰에서 확인한 회원이나 단말의 ID를 요청에 담아 두는 키다.
type userKey struct{}

// newGateway는 고객과 단말의 토큰을 확인하고, 이 게이트웨이의 서비스 키와 확인한 ID만 붙여 서비스로 보낸다.
func newGateway(ctx context.Context, c *Config, key string) http.Handler {
	// 대상(aud)은 경로마다 달라 확인할 때 비교한다. 서명, 발급자, 만료는 verifier가 확인한다.
	verifier := oidc.NewVerifier(c.Issuer, newKeySet(ctx, c.JWKS), &oidc.Config{SkipClientIDCheck: true})
	transport := http.DefaultTransport.(*http.Transport).Clone()
	transport.Proxy = nil // 내부 서비스만 부른다
	transport.MaxIdleConnsPerHost = 100
	transport.ResponseHeaderTimeout = 15 * time.Second

	identities := []string{serviceKey, "Authorization"}
	for _, r := range c.Routes {
		if r.Token != nil {
			identities = append(identities, r.Token.Header)
		}
	}
	mux := http.NewServeMux()
	mux.HandleFunc("GET /health", func(w http.ResponseWriter, _ *http.Request) { _, _ = w.Write([]byte("ok")) })
	mux.HandleFunc("/", func(w http.ResponseWriter, _ *http.Request) {
		problem(w, http.StatusNotFound, "NOT_FOUND", "없는 경로입니다.")
	})
	for _, r := range c.Routes {
		forward := forwarder(r, transport, identities, key)
		for _, p := range r.Public {
			method, rest, _ := strings.Cut(p, " ")
			mux.Handle(method+" "+strings.TrimSuffix(r.Path, "/")+strings.TrimSuffix(rest, "/"), forward)
		}
		mux.Handle(r.Path, signedIn(r, verifier, forward))
	}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !plain(r.URL) {
			problem(w, http.StatusBadRequest, "INVALID_REQUEST", "경로를 읽을 수 없습니다.")
			return
		}
		r.Body = http.MaxBytesReader(w, r.Body, maxBody)
		mux.ServeHTTP(w, r)
	})
}

func signedIn(route Route, verifier *oidc.IDTokenVerifier, next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if route.Token == nil {
			problem(w, http.StatusNotFound, "NOT_FOUND", "없는 경로입니다.")
			return
		}
		ctx, noKeys := watchKeys(r.Context())
		id, reason := identify(r.WithContext(ctx), route.Token, verifier)
		if *noKeys {
			slog.ErrorContext(r.Context(), "인증 서버의 공개 키를 받지 못함", "reason", reason)
			w.Header().Set("Retry-After", "1")
			problem(w, http.StatusServiceUnavailable, "AUTH_UNAVAILABLE", "지금은 로그인을 확인할 수 없습니다. 잠시 뒤 다시 시도해 주세요.")
			return
		}
		if id == "" {
			slog.WarnContext(r.Context(), "토큰 거절", "path", r.URL.Path, "reason", reason)
			w.Header().Set("WWW-Authenticate", "Bearer")
			problem(w, http.StatusUnauthorized, route.Unauthenticated, "로그인이 필요합니다.")
			return
		}
		next.ServeHTTP(w, r.WithContext(context.WithValue(r.Context(), userKey{}, id)))
	})
}

func identify(r *http.Request, want *Token, verifier *oidc.IDTokenVerifier) (id, reason string) {
	raw, ok := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer ")
	if !ok {
		return "", "토큰 없음"
	}
	token, err := verifier.Verify(r.Context(), raw)
	if err != nil {
		return "", err.Error()
	}
	// aud는 부를 수 있는 서비스다. 단말의 토큰으로 고객 API를 부르거나 로그인 확인용 ID 토큰을 보내면 여기서 걸린다.
	found := false
	for _, a := range token.Audience {
		found = found || a == want.Audience
	}
	if !found {
		return "", "다른 서비스의 토큰"
	}
	claims := map[string]any{}
	if err := token.Claims(&claims); err != nil {
		return "", err.Error()
	}
	id, _ = claims[want.Claim].(string)
	return id, "토큰에 " + want.Claim + " 없음"
}

func forwarder(route Route, transport http.RoundTripper, identities []string, key string) http.Handler {
	upstream, _ := url.Parse(route.Upstream)
	proxy := &httputil.ReverseProxy{
		Transport: transport,
		Rewrite: func(r *httputil.ProxyRequest) {
			rest := strings.TrimPrefix(r.In.URL.EscapedPath(), route.Path)
			target := *upstream
			target.Path, _ = url.PathUnescape(upstream.Path + rest)
			target.RawPath = upstream.Path + rest
			target.RawQuery = r.Out.URL.RawQuery
			r.Out.URL, r.Out.Host = &target, ""
			// 밖에서 보낸 자격 증명과 ID는 버리고 여기서 확인한 값만 넣는다. 토큰은 서비스로 넘기지 않는다.
			for _, name := range identities {
				r.Out.Header.Del(name)
			}
			r.Out.Header.Set(serviceKey, key)
			if id, _ := r.In.Context().Value(userKey{}).(string); id != "" {
				r.Out.Header.Set(route.Token.Header, id)
			}
			r.Out.Header.Set(gateway.TraceHeader, gateway.Parent(r.In.Context()))
		},
		ErrorHandler: func(w http.ResponseWriter, r *http.Request, err error) {
			if tooLarge := (*http.MaxBytesError)(nil); errors.As(err, &tooLarge) {
				problem(w, http.StatusRequestEntityTooLarge, "PAYLOAD_TOO_LARGE", "요청 본문은 10MB까지 보낼 수 있습니다.")
				return
			}
			slog.ErrorContext(r.Context(), "서비스 호출 실패", "upstream", route.Upstream, "error", err)
			problem(w, http.StatusBadGateway, "UPSTREAM_ERROR", "서비스를 호출하지 못했습니다.")
		},
	}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		// 앞부분을 인코딩한 경로는 잘라 낼 위치를 알 수 없다.
		if !strings.HasPrefix(r.URL.EscapedPath(), route.Path) {
			problem(w, http.StatusNotFound, "NOT_FOUND", "없는 경로입니다.")
			return
		}
		proxy.ServeHTTP(w, r)
	})
}

// 서비스가 게이트웨이와 다르게 읽을 수 있는 경로는 로그인 확인을 피해 갈 수 있으므로 받지 않는다. platform/kkachi와 같은 규칙이다.
func plain(u *url.URL) bool {
	clean := path.Clean(u.Path)
	if strings.HasSuffix(u.Path, "/") && clean != "/" {
		clean += "/"
	}
	escaped := strings.ToLower(u.EscapedPath())
	return clean == u.Path && !strings.ContainsAny(u.Path, ";\\%") && !strings.Contains(escaped, "%2f") && !strings.Contains(escaped, "%00")
}

func problem(w http.ResponseWriter, status int, code, detail string) {
	w.Header().Set("Content-Type", "application/problem+json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(map[string]any{"type": "about:blank", "title": code, "status": status, "code": code, "detail": detail})
}
