package repository

import (
	"context"
	_ "embed"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"commerce/promotion/internal/domain/model"
	"commerce/promotion/internal/domain/port/outbound"
)

//go:embed schema.sql
var schema string

type Store struct{ pool *pgxpool.Pool }

var (
	_ outbound.CouponStore   = (*Store)(nil)
	_ outbound.CampaignStore = (*Store)(nil)
)

func New(pool *pgxpool.Pool) *Store { return &Store{pool: pool} }

func (s *Store) Migrate(ctx context.Context) error {
	if _, err := s.pool.Exec(ctx, schema); err != nil {
		return err
	}
	_, err := s.AddCampaign(ctx, model.WelcomeCampaign)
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

const campaignColumns = `p.id, p.name, p.tier, p.combinable, p.discount_amount, p.discount_rate, p.min_amount, p.target_type, p.target_id, p.seller_rate, p.valid_days`

func campaignFields(c *model.Campaign) []any {
	return []any{&c.ID, &c.Name, &c.Tier, &c.Combinable, &c.Discount.Amount, &c.Discount.Rate, &c.MinAmount, &c.Target.Type, &c.Target.ID, &c.SellerRate, &c.ValidDays}
}

func scanCampaign(row pgx.CollectableRow) (model.Campaign, error) {
	var c model.Campaign
	return c, row.Scan(campaignFields(&c)...)
}

const selectCoupons = `SELECT c.id, c.member_id, c.expires_at, coalesce(g.member_ids, '{}'), ` + campaignColumns + `
	FROM coupon c JOIN campaign p ON p.id = c.campaign_id LEFT JOIN target_group g ON p.target_type IN ('PRODUCT_GROUP', 'SELLER_GROUP') AND g.id = p.target_id `

func scanCoupon(row pgx.CollectableRow) (model.Coupon, error) {
	var c model.Coupon
	return c, row.Scan(append([]any{&c.ID, &c.MemberID, &c.ExpiresAt, &c.GroupMembers}, campaignFields(&c.Campaign)...)...)
}

// 사용했거나 기한이 남은 예약이 있으면 주문이 쓰고 있는 쿠폰이다.
const inUse = `EXISTS (SELECT 1 FROM coupon_hold h WHERE h.coupon_ids @> ARRAY[c.id] AND (h.status = 'USED' OR (h.status = 'HELD' AND h.expires_at > $2)))`

func (s *Store) Usable(ctx context.Context, memberID string, now time.Time) ([]model.Coupon, error) {
	rows, err := s.pool.Query(ctx, selectCoupons+`WHERE c.member_id = $1 AND c.expires_at > $2 AND NOT `+inUse+` ORDER BY c.expires_at, c.id`, memberID, now)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, scanCoupon)
}

func (s *Store) FindUnused(ctx context.Context, couponIDs []string, now time.Time) ([]model.Coupon, error) {
	if len(couponIDs) == 0 {
		return nil, nil
	}
	rows, err := s.pool.Query(ctx, selectCoupons+`WHERE c.id = ANY($1) AND c.expires_at > $2 AND NOT EXISTS (SELECT 1 FROM coupon_hold h WHERE h.coupon_ids @> ARRAY[c.id] AND h.status = 'USED') ORDER BY c.id`, couponIDs, now)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, scanCoupon)
}

func (s *Store) PutGroup(ctx context.Context, g model.Group) (bool, error) {
	tag, err := s.pool.Exec(ctx, `INSERT INTO target_group AS t (id, type, name, member_ids) VALUES ($1, $2, $3, $4)
		ON CONFLICT (id) DO UPDATE SET name = excluded.name, member_ids = excluded.member_ids WHERE t.type = excluded.type`, g.ID, g.Type, g.Name, g.MemberIDs)
	return tag.RowsAffected() == 1, err
}

func (s *Store) FindGroup(ctx context.Context, id string) (*model.Group, error) {
	rows, err := s.pool.Query(ctx, `SELECT id, type, name, member_ids FROM target_group WHERE id = $1`, id)
	if err != nil {
		return nil, err
	}
	return optional(pgx.CollectExactlyOneRow(rows, pgx.RowToAddrOfStructByPos[model.Group]))
}

func (s *Store) AddCampaign(ctx context.Context, c model.Campaign) (model.Campaign, error) {
	if _, err := s.pool.Exec(ctx, `INSERT INTO campaign VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) ON CONFLICT DO NOTHING`,
		c.ID, c.Name, c.Tier, c.Combinable, c.Discount.Amount, c.Discount.Rate, c.MinAmount, c.Target.Type, c.Target.ID, c.SellerRate, c.ValidDays); err != nil {
		return model.Campaign{}, err
	}
	saved, err := s.FindCampaign(ctx, c.ID)
	if err != nil {
		return model.Campaign{}, err
	}
	return *saved, nil
}

func (s *Store) FindCampaign(ctx context.Context, id string) (*model.Campaign, error) {
	rows, err := s.pool.Query(ctx, `SELECT `+campaignColumns+` FROM campaign p WHERE p.id = $1`, id)
	if err != nil {
		return nil, err
	}
	found, err := pgx.CollectExactlyOneRow(rows, scanCampaign)
	return optional(&found, err)
}

type tx struct{ pgx.Tx }

func (t *tx) Issue(ctx context.Context, c model.Coupon) (model.Coupon, error) {
	if _, err := t.Exec(ctx, `INSERT INTO coupon (id, member_id, campaign_id, expires_at) VALUES ($1, $2, $3, $4) ON CONFLICT (member_id, campaign_id) DO NOTHING`,
		c.ID, c.MemberID, c.Campaign.ID, c.ExpiresAt); err != nil {
		return model.Coupon{}, err
	}
	rows, err := t.Query(ctx, selectCoupons+`WHERE c.member_id = $1 AND c.campaign_id = $2`, c.MemberID, c.Campaign.ID)
	if err != nil {
		return model.Coupon{}, err
	}
	return pgx.CollectExactlyOneRow(rows, scanCoupon)
}

func (t *tx) LockCoupons(ctx context.Context, couponIDs []string, orderID string, now time.Time) ([]model.Coupon, error) {
	// 여러 주문이 같은 쿠폰들을 예약해도 교착하지 않도록 번호 순서로 잠근다.
	if _, err := t.Exec(ctx, `SELECT 1 FROM coupon WHERE id = ANY($1) ORDER BY id FOR UPDATE`, couponIDs); err != nil {
		return nil, err
	}
	// 잠근 뒤에 따로 조회해야 기다리는 사이에 생긴 예약까지 보인다.
	rows, err := t.Query(ctx, selectCoupons+`WHERE c.id = ANY($1) AND NOT EXISTS (SELECT 1 FROM coupon_hold h
		WHERE h.coupon_ids @> ARRAY[c.id] AND h.order_id <> $3 AND (h.status = 'USED' OR (h.status = 'HELD' AND h.expires_at > $2))) ORDER BY c.id`, couponIDs, now, orderID)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, scanCoupon)
}

func (t *tx) LockHold(ctx context.Context, holdID string) (*model.Hold, error) {
	rows, err := t.Query(ctx, `SELECT id, order_id, coupon_ids, status, expires_at FROM coupon_hold WHERE id = $1 FOR UPDATE`, holdID)
	if err != nil {
		return nil, err
	}
	return optional(pgx.CollectExactlyOneRow(rows, pgx.RowToAddrOfStructByPos[model.Hold]))
}

func (t *tx) PutHold(ctx context.Context, h model.Hold) (*model.Hold, error) {
	rows, err := t.Query(ctx, `INSERT INTO coupon_hold AS p (id, order_id, coupon_ids, status, expires_at) VALUES ($1, $2, $3, $4, $5)
		ON CONFLICT (order_id) DO UPDATE SET coupon_ids = excluded.coupon_ids, status = excluded.status, expires_at = excluded.expires_at
		WHERE p.status IN ('HELD', 'RELEASED') RETURNING id, order_id, coupon_ids, status, expires_at`, h.ID, h.OrderID, h.CouponIDs, h.Status, h.ExpiresAt)
	if err != nil {
		return nil, err
	}
	return optional(pgx.CollectExactlyOneRow(rows, pgx.RowToAddrOfStructByPos[model.Hold]))
}

func (t *tx) SaveHold(ctx context.Context, h model.Hold) error {
	_, err := t.Exec(ctx, `UPDATE coupon_hold SET status = $2 WHERE id = $1`, h.ID, h.Status)
	return err
}

func (t *tx) MarkProcessed(ctx context.Context, eventID string) (bool, error) {
	tag, err := t.Exec(ctx, `INSERT INTO processed_event (event_id) VALUES ($1) ON CONFLICT DO NOTHING`, eventID)
	return tag.RowsAffected() == 1, err
}

// optional은 찾는 행이 없으면 nil을 돌려준다.
func optional[T any](found *T, err error) (*T, error) {
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	return found, err
}
