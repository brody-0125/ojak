package main

import (
	"context"
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/coreos/go-oidc/v3/oidc"
	"golang.org/x/oauth2"
)

const (
	signedInPath = "/-/signed-in"
	logoutPath   = "/-/logout"
	loginTime    = 10 * time.Minute // 로그인 화면에 머물 수 있는 시간
	longestBack  = 2000             // 로그인한 뒤 돌아갈 주소의 길이. 브라우저는 4,096바이트가 넘는 쿠키를 저장하지 않는다
)

// login은 브라우저의 로그인을 맡는다. 세션은 암호화한 쿠키에만 있어 서버에 저장하지 않는다. 그래서 서버를 여러 대 두어도 키만 같으면 된다.
type login struct {
	config   *Login
	oauth    *oauth2.Config
	verifier *oidc.IDTokenVerifier // 로그인 확인용 ID 토큰
	seal     cipher.AEAD
	client   *http.Client
	session  string // 세션 쿠키의 이름
}

// session은 쿠키에 담는 내용이다. 토큰은 담지 않는다.
type session struct {
	User  string    `json:"user"`
	Roles []string  `json:"roles"` // 설정의 규칙에 나오는 역할 가운데 이 사용자가 가진 것
	Until time.Time `json:"until"`
}

// attempt는 로그인 화면으로 보낸 요청 하나를 기억한다.
type attempt struct {
	Verifier string    `json:"verifier"`
	Nonce    string    `json:"nonce"`
	Back     string    `json:"back"`
	Until    time.Time `json:"until"`
}

func newLogin(c *Config, keys oidc.KeySet, client *http.Client) *login {
	key := sha256.Sum256([]byte(c.Login.key))
	block, _ := aes.NewCipher(key[:])
	seal, _ := cipher.NewGCMWithRandomNonce(block)
	l := &login{config: c.Login, client: client, seal: seal, session: "ojak-session"}
	// https에서는 다른 하위 도메인이 같은 이름의 쿠키를 심지 못하는 이름을 쓴다.
	if l.secure() {
		l.session = "__Host-" + l.session
	}
	l.verifier = oidc.NewVerifier(c.JWT.Issuer, keys, &oidc.Config{ClientID: c.Login.Client})
	l.oauth = &oauth2.Config{ClientID: c.Login.Client, ClientSecret: c.Login.secret, RedirectURL: c.Login.URL + signedInPath, Scopes: []string{oidc.ScopeOpenID},
		Endpoint: oauth2.Endpoint{AuthURL: c.Login.Authorize, TokenURL: c.Login.Token, AuthStyle: oauth2.AuthStyleInHeader}}
	return l
}

func (l *login) secure() bool { return strings.HasPrefix(l.config.URL, "https://") }

// checkSession은 세션 쿠키로 요청을 허용할지 정한다.
func (p *proxy) checkSession(r *http.Request, rule *Rule) (string, *denied) {
	var s session
	if cookie, err := r.Cookie(p.login.session); err != nil || !p.login.open(cookie, &s) || time.Now().After(s.Until) {
		return "", &denied{http.StatusUnauthorized, "login is required"}
	}
	if !anyOf(rule.Roles, s.Roles) {
		return s.User, &denied{http.StatusForbidden, "not permitted"}
	}
	return s.User, nil
}

func anyOf(wanted, have []string) bool {
	if wanted == nil {
		return true
	}
	for _, role := range have {
		for _, one := range wanted {
			if role == one {
				return true
			}
		}
	}
	return false
}

// refuse는 사람이 주소를 연 것이면 로그인 화면으로 보내거나 이유를 보여 준다. 화면의 스크립트가 보낸 요청에는 상태만 답한다.
func (l *login) refuse(w http.ResponseWriter, r *http.Request, who string, no *denied) {
	w.Header().Set("Cache-Control", "no-store")
	switch opened := r.Method == http.MethodGet && navigates(r); {
	case opened && no.status == http.StatusUnauthorized:
		l.start(w, r)
	case opened && who != "":
		page(w, r, no.status, "noAccess", who)
	default:
		problem(w, no.status, no.reason)
	}
}

// navigates는 주소를 새로 연 요청인지 본다. 다른 화면 안의 틀(iframe)에서는 로그인을 시작하지 않는다.
func navigates(r *http.Request) bool {
	if dest := r.Header.Get("Sec-Fetch-Dest"); dest != "" {
		return dest == "document"
	}
	return strings.Contains(r.Header.Get("Accept"), "text/html")
}

func (l *login) start(w http.ResponseWriter, r *http.Request) {
	back := r.URL.RequestURI()
	if len(back) > longestBack {
		back = r.URL.EscapedPath() // 필터가 긴 주소는 조건을 빼고 같은 화면으로 돌아간다
	}
	if len(back) > longestBack {
		back = "/"
	}
	state, a := rand.Text(), attempt{Verifier: oauth2.GenerateVerifier(), Nonce: rand.Text(), Back: back, Until: time.Now().Add(loginTime)}
	l.set(w, attemptName(state), signedInPath, a, loginTime)
	http.Redirect(w, r, l.oauth.AuthCodeURL(state, oidc.Nonce(a.Nonce), oauth2.S256ChallengeOption(a.Verifier)), http.StatusFound)
}

// 탭마다 이름이 달라야 여러 탭에서 함께 로그인해도 서로 지우지 않는다.
func attemptName(state string) string {
	sum := sha256.Sum256([]byte(state))
	return "ojak-login-" + base64.RawURLEncoding.EncodeToString(sum[:9])
}

// signedIn은 로그인을 마치고 돌아온 요청을 확인해 세션을 만들고, 처음에 연 주소로 보낸다.
func (p *proxy) signedIn(w http.ResponseWriter, r *http.Request) string {
	w.Header().Set("Cache-Control", "no-store")
	l, query := p.login, r.URL.Query()
	name := attemptName(query.Get("state"))
	var a attempt
	cookie, err := r.Cookie(name)
	if err != nil || !l.open(cookie, &a) || time.Now().After(a.Until) {
		page(w, r, http.StatusBadRequest, "tooLong", "")
		return ""
	}
	l.clear(w, name, signedInPath)
	if reason := query.Get("error"); reason != "" {
		slog.Warn("the login server refused the login", "error", reason)
		page(w, r, http.StatusForbidden, "notCompleted", "")
		return ""
	}
	s, err := p.exchange(r.Context(), query.Get("code"), a)
	if err != nil {
		slog.Error("could not finish the login", "error", err.Error())
		page(w, r, http.StatusBadGateway, "loginFailed", "")
		return ""
	}
	l.set(w, l.session, "/", s, l.config.Session)
	http.Redirect(w, r, l.config.URL+a.Back, http.StatusFound)
	return s.User
}

func (p *proxy) exchange(ctx context.Context, code string, a attempt) (*session, error) {
	l := p.login
	token, err := l.oauth.Exchange(oidc.ClientContext(ctx, l.client), code, oauth2.VerifierOption(a.Verifier))
	if err != nil {
		// 이 오류의 글에는 로그인 서버의 답이 그대로 들어 있으므로 상태만 남긴다.
		var refused *oauth2.RetrieveError
		if errors.As(err, &refused) {
			return nil, errors.New("the token endpoint answered " + refused.Response.Status + " " + refused.ErrorCode)
		}
		return nil, err
	}
	raw, _ := token.Extra("id_token").(string)
	id, err := l.verifier.Verify(ctx, raw)
	if err != nil {
		return nil, err
	}
	if id.Nonce != a.Nonce {
		return nil, errors.New("the ID token belongs to another login")
	}
	c, no := p.readToken(ctx, token.AccessToken)
	if no != nil {
		return nil, errors.New(no.reason)
	}
	if c.User == "" {
		return nil, errors.New("the token has no preferred_username")
	}
	s := &session{User: c.User, Until: time.Now().Add(l.config.Session)}
	for _, role := range p.config.roles() {
		if c.has(role) {
			s.Roles = append(s.Roles, role)
		}
	}
	return s, nil
}

// logout은 이 서버의 세션을 지우고 로그인 서버에서도 로그아웃하게 보낸다.
func (l *login) logout(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	if r.Method != http.MethodPost || r.Header.Get("Origin") != l.config.URL {
		problem(w, http.StatusForbidden, "log out from the portal")
		return
	}
	l.clear(w, l.session, "/")
	if !navigates(r) {
		w.WriteHeader(http.StatusNoContent)
		return
	}
	query := url.Values{"client_id": {l.config.Client}, "post_logout_redirect_uri": {l.config.URL + "/"}}
	http.Redirect(w, r, l.config.Logout+"?"+query.Encode(), http.StatusSeeOther)
}

func (l *login) set(w http.ResponseWriter, name, path string, value any, age time.Duration) {
	raw, _ := json.Marshal(value)
	// 이름을 함께 넣어 잠가, 한 쿠키의 값을 다른 이름의 쿠키로 옮겨 쓰지 못하게 한다.
	sealed := base64.RawURLEncoding.EncodeToString(l.seal.Seal(nil, nil, raw, []byte(name)))
	http.SetCookie(w, &http.Cookie{Name: name, Value: sealed, Path: path, MaxAge: int(age.Seconds()), HttpOnly: true, Secure: l.secure(), SameSite: http.SameSiteLaxMode})
}

func (l *login) clear(w http.ResponseWriter, name, path string) {
	http.SetCookie(w, &http.Cookie{Name: name, Path: path, MaxAge: -1, HttpOnly: true, Secure: l.secure(), SameSite: http.SameSiteLaxMode})
}

func (l *login) open(cookie *http.Cookie, into any) bool {
	sealed, err := base64.RawURLEncoding.DecodeString(cookie.Value)
	if err != nil {
		return false
	}
	raw, err := l.seal.Open(nil, nil, sealed, []byte(cookie.Name))
	return err == nil && json.Unmarshal(raw, into) == nil
}
