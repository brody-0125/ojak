package gateway

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math/rand/v2"
	"net/http"
	"net/url"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"
)

// Kind는 다른 서비스를 부르다 생긴 오류의 종류다.
type Kind string

const (
	// Rejected는 상대가 요청을 거절한 것이다. 다시 보내도 결과가 같다.
	Rejected Kind = "rejected"
	// Unavailable은 연결 실패, 429, 5xx다. 멱등 요청이면 다시 보내도 된다.
	Unavailable Kind = "unavailable"
	// Protocol은 스펙과 다른 응답이다.
	Protocol Kind = "protocol"
)

// RemoteError의 Status는 응답을 받지 못했으면 0이다. 고객에게 보일 문구는 Detail이다. Error()에는 내부 주소가 들어가므로 로그에만 쓴다.
type RemoteError struct {
	Kind         Kind
	Status       int
	Code, Detail string
	Cause        error
	// Request는 메서드와 쿼리를 뺀 주소다. 응답을 받지 못했으면 비어 있고 Cause에 주소가 있다.
	Request string
}

// Error는 부른 주소와 원인을 함께 적는다. 쿼리에는 개인정보가 있을 수 있어 뺀다.
func (e *RemoteError) Error() string {
	var failed *url.Error
	switch {
	case errors.As(e.Cause, &failed):
		return fmt.Sprintf("%s (%s %s: %v)", e.Detail, strings.ToUpper(failed.Op), withoutQuery(failed.URL), failed.Err)
	case e.Cause != nil && e.Request != "":
		return fmt.Sprintf("%s (%s: %v)", e.Detail, e.Request, e.Cause)
	case e.Cause != nil:
		return fmt.Sprintf("%s (%v)", e.Detail, e.Cause)
	}
	return e.Detail
}

func withoutQuery(address string) string {
	before, _, _ := strings.Cut(address, "?")
	return before
}
func (e *RemoteError) Unwrap() error { return e.Cause }

// CallPolicy는 API 하나의 호출 방식이다. ojak이 스펙과 공통값으로 만든다. Attempts가 1이면 다시 보내지 않는다.
type CallPolicy struct {
	Method, Path                   string
	TimeoutMs, AttemptMs, Attempts int
	Headers                        []HeaderRule
}

// HTTPClient는 서비스 키(SERVICE_KEY)와 추적 헤더를 붙이고, API마다 정한 시간 제한과 재시도를 적용한다. 생성된 클라이언트의 Configuration에 넣는다.
func HTTPClient(baseURL string, policies []CallPolicy) *http.Client {
	root := ""
	if base, err := url.Parse(baseURL); err == nil {
		root = strings.TrimSuffix(base.EscapedPath(), "/")
	}
	table := make([]entry, len(policies))
	for i, p := range policies {
		table[i] = entry{p, pattern(root + p.Path), compileHeaders(p.Headers)}
	}
	return &http.Client{Transport: transport{key: Required("SERVICE_KEY"), policies: table}, CheckRedirect: sameOrigin}
}

// 서비스 키가 다른 곳으로 가지 않게, origin이 다른 redirect는 따라가지 않고 받은 3xx 응답을 그대로 돌려준다.
func sameOrigin(next *http.Request, via []*http.Request) error {
	if next.URL.Scheme != via[0].URL.Scheme || next.URL.Host != via[0].URL.Host {
		return http.ErrUseLastResponse
	}
	if len(via) >= 10 {
		return errors.New("stopped after 10 redirects")
	}
	return nil
}

// URL은 다른 서비스의 주소다. <서비스>_URL 환경 변수가 우선한다.
// 변수의 이름은 ojak mock --list가 알려 주는 이름과 같다(lib/names.js의 variableOf). 셸의 변수 이름에 쓸 수 없는 글자는 _로 바꾼다.
func URL(target, fallback string) string {
	name := strings.Map(func(r rune) rune {
		if (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') {
			return r
		}
		return '_'
	}, strings.ToUpper(target))
	if name != "" && name[0] <= '9' {
		name = "_" + name
	}
	return Env(name+"_URL", fallback)
}

type entry struct {
	CallPolicy
	match   *regexp.Regexp
	headers []extraHeader
}

var variable = regexp.MustCompile(`\{[^}]+\}`)

// pattern은 경로의 점처럼 정규식에서 다른 뜻이 있는 문자를 글자 그대로 찾게 한다.
func pattern(path string) *regexp.Regexp {
	parts := variable.Split(path, -1)
	for i, part := range parts {
		parts[i] = regexp.QuoteMeta(escapeNonASCII(part))
	}
	return regexp.MustCompile("^" + strings.Join(parts, "[^/]+") + "$")
}

// 요청 경로는 ASCII가 아닌 글자가 퍼센트로 인코딩되어 있으므로 스펙의 고정 구간도 같은 모양으로 바꾼다.
func escapeNonASCII(text string) string {
	var out strings.Builder
	for _, b := range []byte(text) {
		if b < 0x80 {
			out.WriteByte(b)
		} else {
			fmt.Fprintf(&out, "%%%02X", b)
		}
	}
	return out.String()
}

var digits = regexp.MustCompile(`^\d+$`)

// maxWait보다 긴 Retry-After는 이 값으로 본다. 어차피 제한 시간을 넘어 다시 보내지 않는다.
const maxWait = 24 * time.Hour

type transport struct {
	key      string
	policies []entry
}

// origin은 redirect를 따라가기 전에 처음 보낸 요청이다. 옮겨 간 주소도 처음 부른 API의 방식으로 부른다.
func origin(r *http.Request) *http.Request {
	for r.Response != nil && r.Response.Request != nil {
		r = r.Response.Request
	}
	return r
}

func (t transport) RoundTrip(r *http.Request) (*http.Response, error) {
	called := origin(r)
	i := slices.IndexFunc(t.policies, func(p entry) bool {
		return p.Method == called.Method && p.match.MatchString(called.URL.EscapedPath())
	})
	if i < 0 {
		return nil, fmt.Errorf("this API is not listed in ojak.yaml: %s %s", r.Method, r.URL.Path)
	}
	policy := t.policies[i]
	var body []byte
	if r.Body != nil {
		var err error
		body, err = io.ReadAll(r.Body)
		_ = r.Body.Close()
		if err != nil {
			return nil, err
		}
	}
	ctx, cancel := context.WithTimeout(r.Context(), time.Duration(policy.TimeoutMs)*time.Millisecond)
	defer cancel()
	deadline, _ := ctx.Deadline()
	parent := Parent(r.Context())
	for attempt := 1; ; attempt++ {
		request := r.Clone(ctx)
		request.Header.Set("X-Service-Key", t.key)
		request.Header.Set(TraceHeader, parent)
		// 시각이 든 토큰은 다시 보낼 때도 새로 만든다.
		for _, h := range policy.headers {
			value, err := h.value(r.Method, r.URL.EscapedPath())
			if err != nil {
				return nil, err
			}
			request.Header.Set(h.name, value)
		}
		if body != nil {
			request.Body = io.NopCloser(bytes.NewReader(body))
		}
		response, err := once(request, time.Duration(policy.AttemptMs)*time.Millisecond)
		if r.Context().Err() != nil || (err == nil && !retryable(response.StatusCode)) {
			return response, err
		}
		wait := time.Duration(rand.Int64N(int64(min(1000, 100<<(attempt-1))))) * time.Millisecond
		if err == nil {
			if after := response.Header.Get("Retry-After"); digits.MatchString(after) {
				wait = maxWait
				if seconds, parseErr := strconv.Atoi(after); parseErr == nil && seconds < int(maxWait/time.Second) {
					wait = time.Duration(seconds) * time.Second
				}
			}
		}
		if attempt >= policy.Attempts || time.Now().Add(wait).After(deadline) {
			return response, err
		}
		select {
		case <-time.After(wait):
		case <-r.Context().Done():
			return nil, r.Context().Err()
		}
	}
}

// once는 본문까지 받아야 끝난 것으로 본다.
func once(r *http.Request, limit time.Duration) (*http.Response, error) {
	ctx, cancel := context.WithTimeout(r.Context(), limit)
	defer cancel()
	response, err := http.DefaultTransport.RoundTrip(r.WithContext(ctx))
	if err != nil {
		return nil, err
	}
	defer response.Body.Close()
	content, err := io.ReadAll(response.Body)
	if err != nil {
		return nil, err
	}
	response.Body = io.NopCloser(bytes.NewReader(content))
	return response, nil
}

func retryable(status int) bool {
	return status == 429 || status == 502 || status == 503 || status == 504
}

// Call은 생성된 요청의 Execute를 부르고 오류를 세 종류로 나눈다.
func Call[T any](service string, execute func() (T, *http.Response, error)) (T, error) {
	value, response, err := execute()
	return value, remoteError(service, response, err)
}

// Run은 본문이 없는 응답을 받는 요청에 쓴다.
func Run(service string, execute func() (*http.Response, error)) error {
	response, err := execute()
	return remoteError(service, response, err)
}

func remoteError(service string, response *http.Response, err error) error {
	if err == nil {
		return nil
	}
	if response == nil {
		return &RemoteError{Unavailable, 0, "UPSTREAM_UNAVAILABLE", "Could not connect to the " + service + " service.", err, ""}
	}
	request := ""
	if response.Request != nil {
		request = response.Request.Method + " " + withoutQuery(response.Request.URL.String())
	}
	status := response.StatusCode
	switch {
	case status >= 500 || status == http.StatusTooManyRequests:
		return &RemoteError{Unavailable, status, "UPSTREAM_UNAVAILABLE", fmt.Sprintf("The %s service did not respond: %d", service, status), err, request}
	case status < 400:
		return &RemoteError{Protocol, status, "UPSTREAM_ERROR", "Could not read the response of the " + service + " service.", err, request}
	}
	problem := struct{ Code, Detail string }{"UPSTREAM_REJECTED", "The " + service + " service rejected the request."}
	// 본문이 없거나 형식이 다르면 기본 문구를 쓴다.
	if body, readErr := io.ReadAll(response.Body); readErr == nil {
		_ = json.Unmarshal(body, &problem)
	}
	return &RemoteError{Rejected, status, problem.Code, problem.Detail, err, request}
}
