// 고객과 단말이 들어오는 공통 인증 게이트웨이. 서비스끼리의 호출은 지나지 않는다.
package main

import (
	"context"
	"errors"
	"flag"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	gateway "gitlab.example.com/commerce/platform/platform/runtime/go"
)

func main() {
	path := flag.String("config", "config.yaml", "설정 파일")
	flag.Parse()
	gateway.SetupLogs()
	if err := run(*path); err != nil {
		slog.Error("종료", "error", err)
		os.Exit(1)
	}
}

func run(path string) error {
	config, err := load(path)
	if err != nil {
		return err
	}
	key := os.Getenv("SERVICE_KEY")
	if key == "" {
		return errors.New("SERVICE_KEY가 필요합니다")
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	handler := gateway.Middleware("auth-gateway", newGateway(context.Background(), config, key))
	server := &http.Server{Addr: config.Listen, Handler: handler, ReadHeaderTimeout: 5 * time.Second}
	finished := make(chan struct{})
	go func() {
		defer close(finished)
		<-ctx.Done()
		shutdown, cancel := context.WithTimeout(context.Background(), 20*time.Second)
		defer cancel()
		_ = server.Shutdown(shutdown)
	}()
	slog.Info("auth-gateway 시작", "addr", server.Addr)
	if err := server.ListenAndServe(); !errors.Is(err, http.ErrServerClosed) {
		return err
	}
	<-finished // 처리하던 요청이 끝날 때까지 기다린다.
	return nil
}
