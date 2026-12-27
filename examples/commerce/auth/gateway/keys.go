package main

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"sync"
	"time"

	"github.com/coreos/go-oidc/v3/oidc"
)

const (
	// 모르는 키로 서명한 토큰이 이어져도 인증 서버를 이 간격보다 자주 부르지 않는다. 키를 바꾼 직후의 토큰은 이 시간만큼 거절될 수 있다.
	keysInterval = 10 * time.Second
	// 실패한 뒤에는 빨리 회복하도록 더 짧게 기다린다.
	keysRetry = time.Second
)

var errNoKeys = errors.New("공개 키를 받지 못했습니다")

// noKeysKey는 공개 키를 받지 못했는지를 요청에 담아 두는 키다.
type noKeysKey struct{}

// watchKeys가 돌려주는 값은 토큰을 확인하다 공개 키를 받지 못하면 true가 된다. verifier가 원래 오류를 문자열로 바꾸므로 따로 알린다.
func watchKeys(ctx context.Context) (context.Context, *bool) {
	missing := new(bool)
	return context.WithValue(ctx, noKeysKey{}, missing), missing
}

type keySet struct{ remote oidc.KeySet }

func newKeySet(ctx context.Context, url string) oidc.KeySet {
	client := &http.Client{Timeout: 5 * time.Second, Transport: &keysTransport{next: http.DefaultTransport}}
	return keySet{oidc.NewRemoteKeySet(oidc.ClientContext(ctx, client), url)}
}

func (k keySet) VerifySignature(ctx context.Context, jwt string) ([]byte, error) {
	payload, err := k.remote.VerifySignature(ctx, jwt)
	if missing, ok := ctx.Value(noKeysKey{}).(*bool); ok && errors.Is(err, errNoKeys) {
		*missing = true
	}
	return payload, err
}

// keysTransport는 마지막으로 받은 공개 키나 오류를 정한 시간 동안 다시 돌려준다.
type keysTransport struct {
	next  http.RoundTripper
	mu    sync.Mutex
	until time.Time
	body  []byte
	err   error
}

func (t *keysTransport) RoundTrip(r *http.Request) (*http.Response, error) {
	t.mu.Lock()
	defer t.mu.Unlock()
	if time.Now().After(t.until) {
		t.body, t.err = t.fetch(r)
		wait := keysInterval
		if t.err != nil {
			wait = keysRetry
		}
		t.until = time.Now().Add(wait)
	}
	if t.err != nil {
		return nil, t.err
	}
	return &http.Response{
		StatusCode: http.StatusOK, Proto: "HTTP/1.1", ProtoMajor: 1, ProtoMinor: 1, Request: r,
		Header: http.Header{"Content-Type": {"application/json"}}, Body: io.NopCloser(bytes.NewReader(t.body)), ContentLength: int64(len(t.body)),
	}, nil
}

func (t *keysTransport) fetch(r *http.Request) ([]byte, error) {
	response, err := t.next.RoundTrip(r)
	if err != nil {
		return nil, fmt.Errorf("%w: %w", errNoKeys, err)
	}
	defer response.Body.Close()
	body, err := io.ReadAll(io.LimitReader(response.Body, 1<<20))
	if err != nil {
		return nil, fmt.Errorf("%w: %w", errNoKeys, err)
	}
	if response.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("%w: %s", errNoKeys, response.Status)
	}
	return body, nil
}
