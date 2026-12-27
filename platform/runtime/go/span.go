package gateway

import (
	"bytes"
	"encoding/json"
	"net/http"
	"os"
	"strconv"
	"sync"
	"time"
)

type attribute struct {
	Key   string            `json:"key"`
	Value map[string]string `json:"value"`
}

type span struct {
	TraceID      string      `json:"traceId"`
	SpanID       string      `json:"spanId"`
	ParentSpanID string      `json:"parentSpanId,omitempty"`
	Name         string      `json:"name"`
	Kind         int         `json:"kind"`
	Start        string      `json:"startTimeUnixNano"`
	End          string      `json:"endTimeUnixNano"`
	Attributes   []attribute `json:"attributes"`
}

func newSpan(context, parent string, started time.Time, method, path string, status int, caller string) span {
	s := span{TraceID: context[3:35], SpanID: context[36:52], Name: method + " " + path, Kind: 2,
		Start: strconv.FormatInt(started.UnixNano(), 10), End: strconv.FormatInt(time.Now().UnixNano(), 10),
		Attributes: []attribute{text("http.request.method", method), text("url.path", path), {Key: "http.response.status_code", Value: map[string]string{"intValue": strconv.Itoa(status)}}}}
	if valid.MatchString(parent) {
		s.ParentSpanID = parent[36:52]
	}
	if caller != "" {
		s.Attributes = append(s.Attributes, text("ojak.caller", caller))
	}
	return s
}

func text(key, value string) attribute {
	return attribute{Key: key, Value: map[string]string{"stringValue": value}}
}

// spanExporter는 OTLP 규격의 JSON으로 모아 보낸다. 추적 서버가 없어도 요청 처리에는 영향이 없다.
type spanExporter struct {
	mu      sync.Mutex
	waiting []span
}

var exporter spanExporter

func (e *spanExporter) add(service string, s span) {
	e.mu.Lock()
	defer e.mu.Unlock()
	if len(e.waiting) == 0 {
		time.AfterFunc(time.Second, func() { e.flush(service) })
	}
	if len(e.waiting) < 1000 {
		e.waiting = append(e.waiting, s)
	}
}

func (e *spanExporter) flush(service string) {
	e.mu.Lock()
	spans := e.waiting
	e.waiting = nil
	e.mu.Unlock()
	type m = map[string]any
	body, _ := json.Marshal(m{"resourceSpans": []m{{"resource": m{"attributes": []attribute{text("service.name", service)}},
		"scopeSpans": []m{{"scope": m{"name": "gateway"}, "spans": spans}}}}})
	client := http.Client{Timeout: 3 * time.Second}
	if r, err := client.Post(Env("OTLP_ENDPOINT", "http://localhost:4318/v1/traces"), "application/json", bytes.NewReader(body)); err == nil {
		_ = r.Body.Close()
	}
}

// Env는 환경 변수를 읽고, 없으면 기본값을 준다.
func Env(key, fallback string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return fallback
}

// Required는 꼭 있어야 하는 비밀값을 읽는다. 없으면 짐작한 값으로 실행하지 않고 멈춘다.
func Required(key string) string {
	v := os.Getenv(key)
	if v == "" {
		panic("the service does not start because the environment variable " + key + " is missing")
	}
	return v
}
