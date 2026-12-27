// Apicurio, 공용 MCP 서버, 포털 서버(까마귀)의 Pod에 함께 넣는 인증 프록시 까치(kkachi). 포털에서는 브라우저의 로그인도 맡는다.
// 제품은 127.0.0.1에서만 듣고, Pod 밖의 요청은 모두 이 프록시를 거친다.
package main

import (
	"context"
	"errors"
	"flag"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"
)

func main() {
	path := flag.String("config", "/etc/kkachi/config.yaml", "configuration file")
	flag.Parse()
	slog.SetDefault(slog.New(slog.NewJSONHandler(os.Stdout, nil)))
	if err := run(*path); err != nil {
		slog.Error("could not start", "error", err.Error())
		os.Exit(1)
	}
}

func run(path string) error {
	config, err := load(path)
	if err != nil {
		return err
	}
	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()
	server := &http.Server{Addr: config.Listen, Handler: newProxy(context.Background(), config), ReadHeaderTimeout: 10 * time.Second}
	listener, err := net.Listen("tcp", config.Listen)
	if err != nil {
		return err
	}
	slog.Info("started", "listen", config.Listen, "upstream", config.Upstream)
	return serve(ctx, server, listener)
}

// serve runs the server until ctx ends, and returns only after the requests in progress are answered.
func serve(ctx context.Context, server *http.Server, listener net.Listener) error {
	finished := make(chan struct{})
	go func() {
		defer close(finished)
		<-ctx.Done()
		wait, cancel := context.WithTimeout(context.Background(), 20*time.Second)
		defer cancel()
		_ = server.Shutdown(wait)
	}()
	if err := server.Serve(listener); !errors.Is(err, http.ErrServerClosed) {
		return err
	}
	<-finished
	return nil
}
