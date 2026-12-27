package main

import (
	"bytes"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"os"
	"slices"
	"strings"
	"time"

	"go.yaml.in/yaml/v3"
)

type Config struct {
	Listen   string   `yaml:"listen"`
	Upstream string   `yaml:"upstream"`
	Health   string   `yaml:"health"`  // 제품이 준비됐는지 확인할 경로
	Origins  []string `yaml:"origins"` // 브라우저 호출을 허용할 포털 주소
	JWT      JWT      `yaml:"jwt"`
	// 확인한 사용자의 이름을 담아 제품에 보낼 헤더. 클라이언트가 보낸 같은 이름의 헤더는 버린다.
	UserHeader string `yaml:"userHeader"`
	Login      *Login `yaml:"login"` // access: login을 쓸 때만 적는다
	Rules      []Rule `yaml:"rules"` // 위에서부터 처음 맞는 규칙을 쓴다. 맞는 규칙이 없으면 거절한다.
}

type JWT struct {
	Issuer  string   `yaml:"issuer"`
	JWKS    string   `yaml:"jwks"`
	Clients []string `yaml:"clients"` // 토큰을 발급받을 수 있는 클라이언트
}

// Login은 브라우저의 로그인 설정이다. 비밀 값은 설정 파일이 아니라 환경 변수로 받는다.
type Login struct {
	URL       string        `yaml:"url"` // 사람이 여는 이 서버의 주소
	Client    string        `yaml:"client"`
	Authorize string        `yaml:"authorize"` // 브라우저가 여는 로그인 주소
	Logout    string        `yaml:"logout"`    // 브라우저가 여는 로그아웃 주소
	Token     string        `yaml:"token"`     // 이 서버가 부르는 토큰 주소
	Session   time.Duration `yaml:"session"`   // 다시 확인하지 않는 시간. 계정을 막아도 이 시간까지는 볼 수 있다
	secret    string
	key       string
}

type Rule struct {
	Path    string   `yaml:"path"` // *는 한 칸, 끝의 **는 나머지 전부
	Methods []string `yaml:"methods"`
	Access  string   `yaml:"access"`  // public, jwt, login, deny
	Roles   []string `yaml:"roles"`   // jwt, login: 이 가운데 하나가 있어야 한다. "클라이언트/역할" 또는 realm 역할
	Clients []string `yaml:"clients"` // jwt: 이 클라이언트의 토큰만 받는다. 적지 않으면 jwt.clients 전체
}

func load(path string) (*Config, error) {
	raw, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	var c Config
	decoder := yaml.NewDecoder(bytes.NewReader(raw))
	decoder.KnownFields(true)
	if err := decoder.Decode(&c); err != nil {
		return nil, err
	}
	if c.Login != nil {
		c.Login.secret, c.Login.key = os.Getenv("LOGIN_CLIENT_SECRET"), os.Getenv("SESSION_KEY")
	}
	return &c, c.check()
}

// 규칙을 잘못 적으면 열린 채로 뜨지 않고 시작에 실패한다.
func (c *Config) check() error {
	if u, err := url.Parse(c.Upstream); err != nil || u.Host == "" {
		return fmt.Errorf("invalid upstream address: %q", c.Upstream)
	}
	if c.Listen == "" || c.Health == "" || c.JWT.Issuer == "" || c.JWT.JWKS == "" || len(c.JWT.Clients) == 0 {
		return errors.New("listen, health, jwt.issuer, jwt.jwks and jwt.clients are required")
	}
	if slices.Contains(c.Origins, "*") {
		return errors.New("list each portal address in origins")
	}
	if c.Login != nil {
		if err := c.Login.check(); err != nil {
			return err
		}
		if !slices.Contains(c.JWT.Clients, c.Login.Client) {
			return errors.New("add login.client to jwt.clients")
		}
	}
	for _, r := range c.Rules {
		switch {
		case !strings.HasPrefix(r.Path, "/"):
			return fmt.Errorf("path starts with /: %q", r.Path)
		case r.Access != "public" && r.Access != "jwt" && r.Access != "login" && r.Access != "deny":
			return fmt.Errorf("%s: access is public, jwt, login or deny", r.Path)
		case r.Access == "login" && c.Login == nil:
			return fmt.Errorf("%s: access login needs the login section", r.Path)
		// 브라우저는 다른 사이트가 보낸 요청에도 쿠키를 붙인다. 쓰기 요청을 받으려면 그런 요청을 막는 일까지 필요하므로 지금은 읽기만 받는다.
		case r.Access == "login" && !readOnly(r.Methods):
			return fmt.Errorf("%s: access login needs methods, and only GET and HEAD are allowed", r.Path)
		case (r.Roles != nil && r.Access != "jwt" && r.Access != "login") || (r.Clients != nil && r.Access != "jwt"):
			return fmt.Errorf("%s: roles are used only with access jwt or login, and clients only with access jwt", r.Path)
		// 목록을 비워 두면 제한이 없는 것인지 모두 막는 것인지 알 수 없다.
		case (r.Roles != nil && !filled(r.Roles)) || (r.Clients != nil && !filled(r.Clients)):
			return fmt.Errorf("%s: roles and clients need at least one name", r.Path)
		case slices.ContainsFunc(r.Clients, func(client string) bool { return !slices.Contains(c.JWT.Clients, client) }):
			return fmt.Errorf("%s: clients can only list names in jwt.clients", r.Path)
		}
	}
	return nil
}

func (l *Login) check() error {
	u, err := url.Parse(l.URL)
	if err != nil || u.Host == "" || u.Path != "" || u.RawQuery != "" {
		return fmt.Errorf("login.url is an address without a path: %q", l.URL)
	}
	// http에서는 쿠키를 중간에서 읽을 수 있다. 이 컴퓨터에서 시험할 때만 받는다.
	if u.Scheme != "https" && (u.Scheme != "http" || (u.Hostname() != "localhost" && u.Hostname() != "127.0.0.1")) {
		return errors.New("login.url must start with https")
	}
	if l.Client == "" || l.Authorize == "" || l.Logout == "" || l.Token == "" || l.Session <= 0 {
		return errors.New("login.client, login.authorize, login.logout, login.token and login.session are required")
	}
	if l.secret == "" || len(l.key) < 32 {
		return errors.New("set LOGIN_CLIENT_SECRET, and SESSION_KEY with at least 32 random characters")
	}
	return nil
}

// roles는 규칙에 나오는 역할을 모은다.
func (c *Config) roles() []string {
	var all []string
	for _, r := range c.Rules {
		all = append(all, r.Roles...)
	}
	slices.Sort(all)
	return slices.Compact(all)
}

func readOnly(methods []string) bool {
	return len(methods) > 0 && !slices.ContainsFunc(methods, func(m string) bool { return m != http.MethodGet && m != http.MethodHead })
}

func filled(names []string) bool { return len(names) > 0 && !slices.Contains(names, "") }
