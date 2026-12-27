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
	"github.com/redis/go-redis/v9"

	"commerce/shipping/internal/api/adapter"
	"commerce/shipping/internal/api/controller"
	"commerce/shipping/internal/domain/service"
	"commerce/shipping/internal/generated/events"
	"commerce/shipping/internal/infrastructure/client"
	"commerce/shipping/internal/infrastructure/client/carrier"
	"commerce/shipping/internal/infrastructure/messaging"
	"commerce/shipping/internal/infrastructure/repository"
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

	pool, err := pgxpool.New(ctx, gateway.Env("DATABASE_URL", "postgres://app:temp@localhost:5505/app"))
	if err != nil {
		return err
	}
	defer pool.Close()
	store := repository.New(pool)
	if err := store.Migrate(ctx); err != nil {
		return err
	}
	redisOptions, err := redis.ParseURL(gateway.Env("REDIS_URL", "redis://localhost:6605"))
	if err != nil {
		return err
	}
	step, err := time.ParseDuration(gateway.Env("CARRIER_STEP", "10s"))
	if err != nil {
		return err
	}
	shipments := service.New(store, carrier.NewSimulator(redis.NewClient(redisOptions), step), client.NewOrderAdapter(client.New()))

	kafka, err := gateway.Connect("shipping", events.Delivery)
	if err != nil {
		return err
	}
	defer kafka.Close()

	go messaging.Relay(ctx, pool, kafka)
	go gateway.Consume(ctx, kafka, events.Delivery, adapter.Handler(shipments))
	go func() {
		for ctx.Err() == nil {
			if err := shipments.AdvanceAll(ctx); err != nil && ctx.Err() == nil {
				slog.Warn("배송 조회 실패", "error", err)
			}
			time.Sleep(time.Second)
		}
	}()

	server := &http.Server{Addr: ":" + gateway.Env("PORT", "8086"), Handler: gateway.Middleware("shipping", controller.Router(shipments)), ReadHeaderTimeout: 5 * time.Second}
	finished := make(chan struct{})
	go func() {
		defer close(finished)
		<-ctx.Done()
		shutdown, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		_ = server.Shutdown(shutdown)
	}()
	slog.Info("shipping 시작", "addr", server.Addr)
	if err := server.ListenAndServe(); !errors.Is(err, http.ErrServerClosed) {
		return err
	}
	<-finished // 처리하던 요청이 끝날 때까지 기다린다.
	return nil
}
