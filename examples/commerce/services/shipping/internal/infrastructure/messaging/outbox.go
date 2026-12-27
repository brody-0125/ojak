package messaging

import (
	"context"
	"log/slog"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/twmb/franz-go/pkg/kgo"

	gateway "gitlab.example.com/commerce/platform/platform/runtime/go"
)

// Relay는 outbox에 쌓인 이벤트를 순서대로 Kafka에 보낸다.
func Relay(ctx context.Context, pool *pgxpool.Pool, client *kgo.Client) {
	var cleaned time.Time
	for ctx.Err() == nil {
		if time.Since(cleaned) > time.Hour {
			if err := cleanUp(ctx, pool); err != nil {
				slog.Warn("지난 이벤트 삭제 실패", "error", err)
			}
			cleaned = time.Now()
		}
		n, err := flush(ctx, pool, client)
		if err != nil {
			slog.Warn("outbox 발행 실패, 재시도합니다", "error", err)
			time.Sleep(time.Second)
		} else if n == 0 {
			time.Sleep(200 * time.Millisecond)
		}
	}
}

// cleanUp은 발행한 이벤트를 7일 뒤에 지운다. 처리한 이벤트 번호는 토픽의 보관 기간보다 길게 두어 다시 받아도 알아본다.
func cleanUp(ctx context.Context, pool *pgxpool.Pool) error {
	_, err := pool.Exec(ctx, `
		DELETE FROM outbox WHERE sent_at < now() - interval '7 days';
		DELETE FROM processed_event WHERE processed_at < now() - interval '30 days';`)
	return err
}

func flush(ctx context.Context, pool *pgxpool.Pool, client *kgo.Client) (int, error) {
	sent := 0
	err := pgx.BeginFunc(ctx, pool, func(tx pgx.Tx) error {
		// 인스턴스가 여럿이어도 한 곳만 보내 순서를 지킨다.
		var locked bool
		if err := tx.QueryRow(ctx, `SELECT pg_try_advisory_xact_lock(1)`).Scan(&locked); err != nil || !locked {
			return err
		}
		rows, err := tx.Query(ctx, `SELECT seq, event_id, topic, key, payload, created_at, traceparent FROM outbox WHERE sent_at IS NULL ORDER BY seq LIMIT 100`)
		if err != nil {
			return err
		}
		type item struct {
			seq            int64
			id, topic, key string
			payload        []byte
			at             time.Time
			traceparent    string
		}
		items, err := pgx.CollectRows(rows, func(r pgx.CollectableRow) (i item, err error) {
			return i, r.Scan(&i.seq, &i.id, &i.topic, &i.key, &i.payload, &i.at, &i.traceparent)
		})
		if err != nil {
			return err
		}
		for _, i := range items {
			event := gateway.Event{ID: i.id, Topic: i.topic, Key: i.key, Traceparent: i.traceparent, Payload: i.payload, At: i.at}
			if err := gateway.Publish(ctx, client, "shipping", event); err != nil {
				return err
			}
			if _, err := tx.Exec(ctx, `UPDATE outbox SET sent_at = now() WHERE seq = $1`, i.seq); err != nil {
				return err
			}
		}
		sent = len(items)
		return nil
	})
	return sent, err
}
