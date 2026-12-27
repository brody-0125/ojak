package outbound

import (
	"context"
	"time"

	"commerce/promotion/internal/domain/model"
)

// Tx는 트랜잭션 하나에서 쓰는 저장소다.
type Tx interface {
	// Issue는 회원이 같은 조건의 쿠폰을 이미 받았으면 그 쿠폰을 돌려준다.
	Issue(ctx context.Context, c model.Coupon) (model.Coupon, error)
	// LockCoupons는 쿠폰을 잠그고, 다른 주문이 쓰거나 예약하지 않은 쿠폰만 돌려준다.
	LockCoupons(ctx context.Context, couponIDs []string, orderID string, now time.Time) ([]model.Coupon, error)
	LockHold(ctx context.Context, holdID string) (*model.Hold, error)
	// PutHold는 주문의 예약을 만들거나 쿠폰과 기한을 바꾼다. 이미 쓰거나 취소한 주문이면 nil을 돌려준다.
	PutHold(ctx context.Context, h model.Hold) (*model.Hold, error)
	SaveHold(ctx context.Context, h model.Hold) error
	// MarkProcessed는 처음 보는 이벤트면 true를 돌려준다.
	MarkProcessed(ctx context.Context, eventID string) (bool, error)
}

type CouponStore interface {
	// InTx는 fn이 오류를 돌려주면 전체를 되돌린다.
	InTx(ctx context.Context, fn func(Tx) error) error
	Usable(ctx context.Context, memberID string, now time.Time) ([]model.Coupon, error)
	// FindUnused는 예약 여부와 상관없이, 쓰지 않았고 기한이 남은 쿠폰을 찾는다.
	FindUnused(ctx context.Context, couponIDs []string, now time.Time) ([]model.Coupon, error)
}

type CampaignStore interface {
	// PutGroup은 그룹에 든 상품이나 셀러를 모두 바꾼다. 종류가 다른 그룹이 이미 있으면 false를 돌려준다.
	PutGroup(ctx context.Context, g model.Group) (bool, error)
	FindGroup(ctx context.Context, id string) (*model.Group, error)
	// AddCampaign은 이미 있으면 바꾸지 않고, 저장된 조건을 돌려준다.
	AddCampaign(ctx context.Context, c model.Campaign) (model.Campaign, error)
	FindCampaign(ctx context.Context, id string) (*model.Campaign, error)
}
