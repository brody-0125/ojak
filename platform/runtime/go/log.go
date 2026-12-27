package gateway

import (
	"context"
	"log/slog"
	"os"
)

// SetupLogs는 로그를 한 줄에 JSON 하나씩 남기고, 처리 중인 요청이나 이벤트의 추적 번호를 붙인다.
func SetupLogs() { slog.SetDefault(slog.New(traceHandler{slog.NewJSONHandler(os.Stdout, nil)})) }

type traceHandler struct{ slog.Handler }

func (h traceHandler) Handle(ctx context.Context, r slog.Record) error {
	if parent, ok := ctx.Value(key{}).(string); ok {
		r.AddAttrs(slog.String("trace_id", parent[3:35]))
	}
	return h.Handler.Handle(ctx, r)
}

func (h traceHandler) WithAttrs(attrs []slog.Attr) slog.Handler {
	return traceHandler{h.Handler.WithAttrs(attrs)}
}
func (h traceHandler) WithGroup(name string) slog.Handler {
	return traceHandler{h.Handler.WithGroup(name)}
}

func levelOf(status int) slog.Level {
	switch {
	case status >= 500:
		return slog.LevelError
	case status >= 400:
		return slog.LevelWarn
	}
	return slog.LevelInfo
}
