package main

import (
	"bytes"
	"errors"
	"fmt"
	"net/url"
	"os"
	"slices"
	"strings"

	"go.yaml.in/yaml/v3"
)

type Config struct {
	Listen string  `yaml:"listen"`
	Issuer string  `yaml:"issuer"`
	JWKS   string  `yaml:"jwks"`
	Routes []Route `yaml:"routes"`
}

type Route struct {
	Path            string   `yaml:"path"` // /로 끝나면 그 아래 전부, 아니면 그 경로 하나
	Upstream        string   `yaml:"upstream"`
	Token           *Token   `yaml:"token"`           // 없으면 public에 적은 API만 연다
	Public          []string `yaml:"public"`          // "METHOD /경로". 경로는 path 다음부터 적는다
	Unauthenticated string   `yaml:"unauthenticated"` // 401 응답의 code. 기본값은 UNAUTHENTICATED
}

// Token은 받을 토큰의 조건과, 확인한 사용자를 서비스에 전달할 헤더다.
type Token struct {
	Audience string `yaml:"audience"`
	Claim    string `yaml:"claim"`
	Header   string `yaml:"header"`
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
	return &c, c.check()
}

// 규칙을 잘못 적으면 열린 채로 뜨지 않고 시작에 실패한다.
func (c *Config) check() error {
	if c.Listen == "" || c.Issuer == "" || c.JWKS == "" || len(c.Routes) == 0 {
		return errors.New("listen, issuer, jwks, routes가 필요합니다")
	}
	for i := range c.Routes {
		r := &c.Routes[i]
		u, err := url.Parse(r.Upstream)
		switch {
		case !strings.HasPrefix(r.Path, "/") || r.Path == "/":
			return fmt.Errorf("path는 /로 시작하고 서비스마다 달라야 합니다: %q", r.Path)
		case err != nil || u.Host == "" || strings.HasSuffix(r.Path, "/") != strings.HasSuffix(u.Path, "/"):
			return fmt.Errorf("%s: upstream 주소가 잘못됐거나 끝의 /가 path와 다릅니다: %q", r.Path, r.Upstream)
		case r.Token == nil && len(r.Public) == 0:
			return fmt.Errorf("%s: token이나 public이 필요합니다", r.Path)
		case r.Token != nil && (r.Token.Audience == "" || r.Token.Claim == "" || r.Token.Header == ""):
			return fmt.Errorf("%s: token에는 audience, claim, header가 필요합니다", r.Path)
		}
		for _, p := range r.Public {
			if method, path, _ := strings.Cut(p, " "); !slices.Contains([]string{"GET", "POST", "PUT", "PATCH", "DELETE"}, method) || !strings.HasPrefix(path, "/") || strings.HasSuffix(r.Path, "/") == (path == "/") {
				return fmt.Errorf("%s: public은 \"METHOD /경로\"로 적습니다: %q", r.Path, p)
			}
		}
		if r.Unauthenticated == "" {
			r.Unauthenticated = "UNAUTHENTICATED"
		}
	}
	return nil
}
