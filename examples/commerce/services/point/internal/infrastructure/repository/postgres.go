package repository

import (
	"context"
	_ "embed"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"commerce/point/internal/domain/model"
	"commerce/point/internal/domain/port/outbound"
)

//go:embed schema.sql
var schema string

type Store struct{ pool *pgxpool.Pool }

var _ outbound.PointStore = (*Store)(nil)

func New(pool *pgxpool.Pool) *Store { return &Store{pool: pool} }

func (s *Store) Migrate(ctx context.Context) error {
	_, err := s.pool.Exec(ctx, schema)
	return err
}

// CleanUp은 처리한 이벤트 번호를 토픽의 보관 기간보다 길게 두었다가 지운다.
func (s *Store) CleanUp(ctx context.Context) error {
	_, err := s.pool.Exec(ctx, `DELETE FROM processed_event WHERE processed_at < now() - interval '30 days'`)
	return err
}

func (s *Store) InTx(ctx context.Context, fn func(outbound.Tx) error) error {
	return pgx.BeginFunc(ctx, s.pool, func(t pgx.Tx) error { return fn(&tx{t}) })
}

func (s *Store) Available(ctx context.Context, memberID string, now time.Time) (int64, error) {
	var available int64
	err := s.pool.QueryRow(ctx, `
		SELECT COALESCE((SELECT balance FROM account WHERE member_id = $1), 0)::bigint
		     - COALESCE((SELECT sum(amount) FROM point_hold WHERE member_id = $1 AND status = 'HELD' AND expires_at > $2), 0)::bigint`,
		memberID, now).Scan(&available)
	return available, err
}

func (s *Store) Transactions(ctx context.Context, memberID string) ([]model.Transaction, error) {
	rows, err := s.pool.Query(ctx, `SELECT amount, reason, created_at FROM point_transaction WHERE member_id = $1 ORDER BY seq DESC LIMIT 100`, memberID)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowToStructByPos[model.Transaction])
}

type tx struct{ pgx.Tx }

func (t *tx) OpenAccount(ctx context.Context, memberID string) error {
	_, err := t.Exec(ctx, `INSERT INTO account (member_id) VALUES ($1) ON CONFLICT DO NOTHING`, memberID)
	return err
}

func (t *tx) LockAccount(ctx context.Context, memberID string) (balance int64, open bool, err error) {
	err = t.QueryRow(ctx, `SELECT balance, NOT closed FROM account WHERE member_id = $1 FOR UPDATE`, memberID).Scan(&balance, &open)
	if errors.Is(err, pgx.ErrNoRows) {
		return 0, false, nil
	}
	return balance, open, err
}

func (t *tx) CloseAccount(ctx context.Context, memberID string) error {
	_, err := t.Exec(ctx, `UPDATE account SET closed = true WHERE member_id = $1`, memberID)
	return err
}

func (t *tx) Record(ctx context.Context, memberID string, amount int64, reason string) error {
	_, err := t.Exec(ctx, `WITH entry AS (INSERT INTO point_transaction (member_id, amount, reason) VALUES ($1, $2, $3))
		UPDATE account SET balance = balance + $2 WHERE member_id = $1`, memberID, amount, reason)
	return err
}

func (t *tx) HeldByOthers(ctx context.Context, memberID, orderID string, now time.Time) (int64, error) {
	var held int64
	err := t.QueryRow(ctx, `SELECT COALESCE(sum(amount), 0)::bigint FROM point_hold WHERE member_id = $1 AND order_id <> $2 AND status = 'HELD' AND expires_at > $3`, memberID, orderID, now).Scan(&held)
	return held, err
}

func (t *tx) LockHold(ctx context.Context, holdID string) (*model.Hold, error) {
	return t.hold(ctx, `id = $1 FOR UPDATE`, holdID)
}

func (t *tx) LockHoldByOrder(ctx context.Context, orderID string) (*model.Hold, error) {
	return t.hold(ctx, `order_id = $1 FOR UPDATE`, orderID)
}

const holdColumns = `id, order_id, member_id, amount, restored, status, expires_at`

func (t *tx) hold(ctx context.Context, where, value string) (*model.Hold, error) {
	return scan(t.QueryRow(ctx, `SELECT `+holdColumns+` FROM point_hold WHERE `+where, value))
}

func (t *tx) PutHold(ctx context.Context, h model.Hold) (*model.Hold, error) {
	return scan(t.QueryRow(ctx, `INSERT INTO point_hold AS p (`+holdColumns+`) VALUES ($1, $2, $3, $4, $5, $6, $7)
		ON CONFLICT (order_id) DO UPDATE SET amount = excluded.amount, status = excluded.status, expires_at = excluded.expires_at
		WHERE p.status IN ('HELD', 'RELEASED') AND p.member_id = excluded.member_id RETURNING `+holdColumns,
		h.ID, h.OrderID, h.MemberID, h.Amount, h.Restored, h.Status, h.ExpiresAt))
}

func scan(row pgx.Row) (*model.Hold, error) {
	var h model.Hold
	err := row.Scan(&h.ID, &h.OrderID, &h.MemberID, &h.Amount, &h.Restored, &h.Status, &h.ExpiresAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	return &h, err
}

func (t *tx) SaveHold(ctx context.Context, h model.Hold) error {
	_, err := t.Exec(ctx, `UPDATE point_hold SET restored = $2, status = $3 WHERE id = $1`, h.ID, h.Restored, h.Status)
	return err
}

func (t *tx) MarkProcessed(ctx context.Context, eventID string) (bool, error) {
	tag, err := t.Exec(ctx, `INSERT INTO processed_event (event_id) VALUES ($1) ON CONFLICT DO NOTHING`, eventID)
	return tag.RowsAffected() == 1, err
}
