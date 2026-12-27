package main

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"commerce/promotion/internal/api/adapter"
	"commerce/promotion/internal/api/controller"
	"commerce/promotion/internal/domain/service"
	"commerce/promotion/internal/generated/events"
	"commerce/promotion/internal/infrastructure/repository"
	gateway "gitlab.example.com/commerce/platform/platform/runtime/go"
)

func main() {
	gateway.SetupLogs()
	if err := run(); err != nil {
		slog.Error("종료", "error", err)
		os.Exit(1)
	}
}

func run() error {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	pool, err := pgxpool.New(ctx, gateway.Env("DATABASE_URL", "postgres://app:temp@localhost:5508/app"))
	if err != nil {
		return err
	}
	defer pool.Close()
	store := repository.New(pool)
	if err := store.Migrate(ctx); err != nil {
		return err
	}
	promotions := service.New(store)

	kafka, err := gateway.Connect("promotion", events.Delivery)
	if err != nil {
		return err
	}
	defer kafka.Close()

	go gateway.Consume(ctx, kafka, events.Delivery, adapter.Handler(promotions))
	go func() {
		for ctx.Err() == nil {
			if err := store.CleanUp(ctx); err != nil && ctx.Err() == nil {
				slog.Warn("지난 이벤트 삭제 실패", "error", err)
			}
			select {
			case <-ctx.Done():
			case <-time.After(time.Hour):
			}
		}
	}()

	server := &http.Server{Addr: ":" + gateway.Env("PORT", "8095"), Handler: gateway.Middleware("promotion", controller.Router(promotions, service.NewCampaigns(store, store))), ReadHeaderTimeout: 5 * time.Second}
	finished := make(chan struct{})
	go func() {
		defer close(finished)
		<-ctx.Done()
		shutdown, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		_ = server.Shutdown(shutdown)
	}()
	slog.Info("promotion 시작", "addr", server.Addr)
	if err := server.ListenAndServe(); !errors.Is(err, http.ErrServerClosed) {
		return err
	}
	<-finished // 처리하던 요청이 끝날 때까지 기다린다.
	return nil
}
