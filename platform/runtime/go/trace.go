// Package gateway는 생성 코드와 함께 쓰는 공통 코드다. 주소, 인증, 타임아웃, 오류, Kafka 연결, 재시도, 추적만 맡는다.
package gateway

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"fmt"
	"log/slog"
	"net/http"
	"regexp"
	"strings"
	"time"
)

// TraceHeader는 요청과 이벤트에 함께 실리는 W3C 추적 헤더다.
const TraceHeader = "traceparent"

type key struct{}

var valid = regexp.MustCompile(`^00-[0-9a-f]{32}-[0-9a-f]{16}-[0-9a-f]{2}$`)

// Continue는 받은 추적 번호를 이어받아 이 서비스의 구간을 새로 만든다. 없거나 잘못됐으면 새 추적을 시작한다.
func Continue(ctx context.Context, parent string) context.Context {
	traceID, flags := random(16), "01"
	if valid.MatchString(parent) && !strings.Contains(parent, strings.Repeat("0", 32)) && parent[36:52] != strings.Repeat("0", 16) {
		traceID, flags = parent[3:35], parent[53:]
	}
	return context.WithValue(ctx, key{}, "00-"+traceID+"-"+random(8)+"-"+flags)
}

// Parent는 다음으로 넘길 traceparent다. 예약 작업처럼 요청이 없으면 새로 만든다.
func Parent(ctx context.Context) string {
	if v, ok := ctx.Value(key{}).(string); ok {
		return v
	}
	return Parent(Continue(ctx, ""))
}

// Middleware는 요청의 추적을 이어받고, 끝나면 이 요청의 구간을 추적 서버로 보낸다.
func Middleware(service string, next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/health" {
			next.ServeHTTP(w, r)
			return
		}
		ctx, started := Continue(r.Context(), r.Header.Get(TraceHeader)), time.Now()
		status := &statusWriter{ResponseWriter: w, status: http.StatusOK}
		next.ServeHTTP(status, r.WithContext(ctx))
		slog.Log(ctx, levelOf(status.status), fmt.Sprintf("%s %s %d %dms", r.Method, r.URL.Path, status.status, time.Since(started).Milliseconds()), "caller", caller(r))
		exporter.add(service, newSpan(Parent(ctx), r.Header.Get(TraceHeader), started, r.Method, r.URL.Path, status.status, caller(r)))
	})
}

type statusWriter struct {
	http.ResponseWriter
	status int
}

func (w *statusWriter) WriteHeader(status int) {
	w.status = status
	w.ResponseWriter.WriteHeader(status)
}

// 개발용 서비스 키는 temp-서비스-key 형식이다.
func caller(r *http.Request) string {
	name, ok := strings.CutPrefix(r.Header.Get("X-Service-Key"), "temp-")
	if !ok {
		return ""
	}
	name, _ = strings.CutSuffix(name, "-key")
	return name
}

func random(n int) string {
	b := make([]byte, n)
	_, _ = rand.Read(b)
	return hex.EncodeToString(b)
}
