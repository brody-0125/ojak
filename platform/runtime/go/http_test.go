package gateway

import (
	"context"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"path"
	"strings"
	"testing"
	"time"
)

func TestCallClassifiesErrors(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("X-Service-Key") != "temp-shipping-key" || !valid.MatchString(r.Header.Get(TraceHeader)) {
			t.Errorf("인증이나 추적 헤더가 없음: %v", r.Header)
		}
		switch r.URL.Path {
		case "/rejected":
			w.WriteHeader(http.StatusNotFound)
			_, _ = w.Write([]byte(`{"code":"ORDER_NOT_FOUND","detail":"주문이 없습니다."}`))
		case "/busy":
			w.WriteHeader(http.StatusTooManyRequests)
		case "/down":
			w.WriteHeader(http.StatusBadGateway)
		}
	}))
	t.Setenv("SERVICE_KEY", "temp-shipping-key")
	policies := []CallPolicy{{http.MethodGet, "/{case}", 1000, 1000, 1, nil}}
	client := HTTPClient(server.URL, policies)
	call := func(url string) error {
		_, err := Call("order", func() (string, *http.Response, error) {
			request, _ := http.NewRequestWithContext(context.Background(), http.MethodGet, url, nil)
			response, err := client.Do(request)
			if err != nil {
				return "", nil, err
			}
			return "", response, errors.New("생성 코드의 오류")
		})
		return err
	}
	for path, want := range map[string]RemoteError{
		"/rejected": {Kind: Rejected, Status: 404, Code: "ORDER_NOT_FOUND"}, "/busy": {Kind: Unavailable, Status: 429, Code: "UPSTREAM_UNAVAILABLE"},
		"/down": {Kind: Unavailable, Status: 502, Code: "UPSTREAM_UNAVAILABLE"}, "/broken": {Kind: Protocol, Status: 200, Code: "UPSTREAM_ERROR"},
	} {
		var got *RemoteError
		if !errors.As(call(server.URL+path), &got) || got.Kind != want.Kind || got.Status != want.Status || got.Code != want.Code {
			t.Errorf("%s: %+v", path, got)
		}
		// 로그에 쓰는 Error()에는 부른 주소와 원인이 있고, 고객에게 보일 Detail에는 없다.
		if text := got.Error(); !strings.Contains(text, "(GET "+server.URL+path+": 생성 코드의 오류)") || strings.Contains(got.Detail, server.URL) {
			t.Errorf("%s: %s", path, text)
		}
	}
	server.Close()
	var got *RemoteError
	if !errors.As(call(server.URL+"/gone?phone=010"), &got) || got.Kind != Unavailable || got.Status != 0 {
		t.Errorf("연결 실패: %+v", got)
	}
	if text := got.Error(); !strings.Contains(text, "(GET "+server.URL+"/gone: ") || !strings.Contains(text, "refused") || strings.Contains(text, "phone") {
		t.Errorf("연결 실패의 문구: %s", text)
	}
}

// 네 언어의 공통 코드가 같은 상황에서 같은 결과를 내는지 확인한다. 같은 표를 언어마다 시험한다.
func TestPolicyLimitsAndRetries(t *testing.T) {
	calls := map[string]int{}
	bodies := map[string]bool{}
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		name := path.Base(r.URL.Path)
		calls[name]++
		body, _ := io.ReadAll(r.Body)
		bodies[string(body)] = true
		switch first := calls[name] == 1; {
		case name == "once" && first, name == "patch":
			w.WriteHeader(http.StatusServiceUnavailable)
		case name == "bug":
			w.WriteHeader(http.StatusInternalServerError)
		case name == "missing":
			w.WriteHeader(http.StatusNotFound)
		case name == "wait" && first:
			w.Header().Set("Retry-After", "60")
			w.WriteHeader(http.StatusServiceUnavailable)
		case name == "huge" && first:
			w.Header().Set("Retry-After", "99999999999999999999")
			w.WriteHeader(http.StatusServiceUnavailable)
		case name == "negative" && first:
			w.Header().Set("Retry-After", "-5")
			w.WriteHeader(http.StatusServiceUnavailable)
		case name == "reset" && first:
			connection, _, _ := w.(http.Hijacker).Hijack()
			_ = connection.Close()
		case name == "slow":
			time.Sleep(300 * time.Millisecond)
		case name == "body" && first: // 헤더만 먼저 보내고 본문을 늦게 보낸다.
			w.(http.Flusher).Flush()
			time.Sleep(300 * time.Millisecond)
		}
	}))
	defer server.Close()
	t.Setenv("SERVICE_KEY", "temp-shipping-key")
	client := HTTPClient(server.URL+"/api/v1", []CallPolicy{
		{http.MethodPut, "/items/{id}", 1000, 100, 2, nil}, {http.MethodPatch, "/items/{id}", 1000, 100, 1, nil},
	})
	send := func(method, target string) int {
		request, _ := http.NewRequest(method, server.URL+target, strings.NewReader("같은 본문"))
		response, err := client.Do(request)
		if err != nil {
			return 0
		}
		return response.StatusCode
	}
	for _, c := range []struct {
		method, name  string
		status, calls int
	}{
		{"PUT", "once", 200, 2}, {"PUT", "reset", 200, 2}, {"PUT", "body", 200, 2}, {"PUT", "missing", 404, 1}, {"PUT", "bug", 500, 1},
		{"PUT", "wait", 503, 1}, {"PUT", "huge", 503, 1}, {"PUT", "negative", 200, 2}, {"PUT", "slow", 0, 2}, {"PATCH", "patch", 503, 1},
	} {
		if status := send(c.method, "/api/v1/items/"+c.name); status != c.status || calls[c.name] != c.calls {
			t.Errorf("%s: 상태 %d, 요청 %d번", c.name, status, calls[c.name])
		}
	}
	if len(bodies) != 1 {
		t.Errorf("다시 보낸 본문이 다르다: %v", bodies)
	}
	if status := send("PUT", "/api/v1/unknown/1"); status != 0 || calls["1"] != 0 {
		t.Error("표에 없는 API를 보냈다")
	}
}

func TestHTTPClientNeedsServiceKey(t *testing.T) {
	t.Setenv("SERVICE_KEY", "")
	defer func() {
		if recover() == nil {
			t.Error("서비스 키가 없는데 클라이언트를 만들었음")
		}
	}()
	HTTPClient("http://localhost", nil)
}

// 모의 서버의 주소에는 퍼센트로 인코딩한 서비스 이름이 들어 있다.
func TestEncodedBasePath(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {}))
	defer server.Close()
	t.Setenv("SERVICE_KEY", "temp-shipping-key")
	base := server.URL + "/rest/%EC%9E%AC%EA%B3%A0%20API/1.0.0"
	response, err := HTTPClient(base, []CallPolicy{{http.MethodGet, "/items", 1000, 100, 1, nil}}).Get(base + "/items")
	if err != nil {
		t.Fatal(err)
	}
	_ = response.Body.Close()
}

func TestNonASCIIPathSegment(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {}))
	defer server.Close()
	t.Setenv("SERVICE_KEY", "temp-shipping-key")
	response, err := HTTPClient(server.URL, []CallPolicy{{http.MethodGet, "/주문/{id}", 1000, 100, 1, nil}}).Get(server.URL + "/주문/1")
	if err != nil {
		t.Fatal(err)
	}
	_ = response.Body.Close()
}

// 다른 origin으로의 redirect는 따라가지 않아 서비스 키가 나가지 않는다. 같은 origin은 따라간다.
func TestRedirectKeepsKeyInOrigin(t *testing.T) {
	leaked := 0
	other := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) { leaked++ }))
	defer other.Close()
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/away":
			http.Redirect(w, r, other.URL+"/away", http.StatusFound)
		case "/here":
			http.Redirect(w, r, "/moved/there", http.StatusFound)
		}
	}))
	defer server.Close()
	t.Setenv("SERVICE_KEY", "temp-shipping-key")
	client := HTTPClient(server.URL, []CallPolicy{{http.MethodGet, "/{case}", 1000, 1000, 1, nil}})
	for name, want := range map[string]int{"away": http.StatusFound, "here": http.StatusOK} {
		response, err := client.Get(server.URL + "/" + name)
		if err != nil || response.StatusCode != want {
			t.Fatalf("%s: %v %v", name, response, err)
		}
		_ = response.Body.Close()
	}
	if leaked != 0 {
		t.Errorf("다른 origin이 요청을 받음: %d", leaked)
	}
}

// platform/test/service-names.test.js와 같은 이름을 확인한다.
func TestURLReadsTheVariableThatOjakPrints(t *testing.T) {
	for service, name := range map[string]string{"inventory": "INVENTORY_URL", "gift-card": "GIFT_CARD_URL", "user.profile": "USER_PROFILE_URL", "2fa": "_2FA_URL"} {
		t.Setenv(name, "http://mock")
		if got := URL(service, "http://default"); got != "http://mock" {
			t.Errorf("%s: got %s", service, got)
		}
	}
	if got := URL("other", "http://default"); got != "http://default" {
		t.Errorf("other: got %s", got)
	}
}
