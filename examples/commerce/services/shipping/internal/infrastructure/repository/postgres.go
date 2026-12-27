package repository

import (
	"context"
	"crypto/rand"
	_ "embed"
	"encoding/hex"
	"encoding/json"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"commerce/shipping/internal/domain/model"
	"commerce/shipping/internal/domain/port/outbound"
	"commerce/shipping/internal/generated/events"
	gateway "gitlab.example.com/commerce/platform/platform/runtime/go"
)

//go:embed schema.sql
var schema string

type Store struct{ pool *pgxpool.Pool }

var _ outbound.ShipmentStore = (*Store)(nil)

func New(pool *pgxpool.Pool) *Store { return &Store{pool: pool} }

func (s *Store) Migrate(ctx context.Context) error {
	_, err := s.pool.Exec(ctx, schema)
	return err
}

func (s *Store) InTx(ctx context.Context, fn func(outbound.Tx) error) error {
	return pgx.BeginFunc(ctx, s.pool, func(t pgx.Tx) error { return fn(&tx{t}) })
}

const columns = `SELECT id, order_id, package_id, tracking_number, label_zpl, status, address, history FROM shipment `

func (s *Store) FindByTracking(ctx context.Context, n string) (*model.Shipment, error) {
	return scan(s.pool.QueryRow(ctx, columns+"WHERE tracking_number = $1", n))
}

func (s *Store) ListMoving(ctx context.Context) ([]string, error) {
	rows, err := s.pool.Query(ctx, `SELECT tracking_number FROM shipment WHERE status IN ('IN_TRANSIT', 'OUT_FOR_DELIVERY')`)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowTo[string])
}

func scan(row pgx.Row) (*model.Shipment, error) {
	var s model.Shipment
	var address, history []byte
	err := row.Scan(&s.ID, &s.OrderID, &s.PackageID, &s.TrackingNumber, &s.LabelZPL, &s.Status, &address, &history)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &s, errors.Join(json.Unmarshal(address, &s.Address), json.Unmarshal(history, &s.History))
}

type tx struct{ pgx.Tx }

func (t *tx) FindByPackage(ctx context.Context, id string) (*model.Shipment, error) {
	return scan(t.QueryRow(ctx, columns+"WHERE package_id = $1", id))
}

func (t *tx) LockByTracking(ctx context.Context, n string) (*model.Shipment, error) {
	return scan(t.QueryRow(ctx, columns+"WHERE tracking_number = $1 FOR UPDATE", n))
}

func (t *tx) Insert(ctx context.Context, s model.Shipment) error {
	_, err := t.Exec(ctx, `INSERT INTO shipment VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
		s.ID, s.OrderID, s.PackageID, s.TrackingNumber, s.LabelZPL, s.Status, s.Address, s.History)
	return err
}

func (t *tx) Save(ctx context.Context, s model.Shipment) error {
	_, err := t.Exec(ctx, `UPDATE shipment SET status = $2, history = $3 WHERE id = $1`, s.ID, s.Status, s.History)
	return err
}

func (t *tx) InsertPickup(ctx context.Context, claimID, orderID, tracking string) error {
	_, err := t.Exec(ctx, `INSERT INTO return_pickup VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`, claimID, orderID, tracking)
	return err
}

func (t *tx) MarkProcessed(ctx context.Context, eventID string) (bool, error) {
	tag, err := t.Exec(ctx, `INSERT INTO processed_event (event_id) VALUES ($1) ON CONFLICT DO NOTHING`, eventID)
	return tag.RowsAffected() == 1, err
}

func (t *tx) PublishStatusChanged(ctx context.Context, s model.Shipment) error {
	return t.enqueue(ctx, events.TopicShippingStatusChanged, s.OrderID, events.NewShippingStatusChanged(s.OrderID, s.TrackingNumber, string(s.Status), last(s)))
}

func (t *tx) PublishDelivered(ctx context.Context, s model.Shipment) error {
	return t.enqueue(ctx, events.TopicShippingDelivered, s.OrderID, events.NewShippingDelivered(s.OrderID, s.TrackingNumber, last(s)))
}

func last(s model.Shipment) time.Time { return s.History[len(s.History)-1].OccurredAt }

func (t *tx) enqueue(ctx context.Context, topic, key string, body any) error {
	payload, err := json.Marshal(body)
	if err != nil {
		return err
	}
	id := make([]byte, 16)
	_, _ = rand.Read(id)
	_, err = t.Exec(ctx, `INSERT INTO outbox (event_id, topic, key, payload, traceparent) VALUES ($1, $2, $3, $4, $5)`,
		hex.EncodeToString(id), topic, key, payload, gateway.Parent(ctx))
	return err
}
