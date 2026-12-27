package inbound

import (
	"context"
	"time"

	"commerce/promotion/internal/domain/model"
)

// HoldCoupons의 Lines가 비어 있으면 할인을 계산하지 않고 예약만 한다.
type HoldCoupons struct {
	OrderID, MemberID string
	CouponIDs         []string
	Lines             []model.Line
}

type PromotionUseCase interface {
	// Coupons는 지금 쓸 수 있는 쿠폰만 돌려준다.
	Coupons(ctx context.Context, memberID string) ([]model.Coupon, error)
	// Quote는 이미 썼거나 기한이 지난 쿠폰을 빼고 계산한다. 다른 주문이 예약한 쿠폰인지는 Hold가 확인한다.
	Quote(ctx context.Context, lines []model.Line, couponIDs []string) (model.Quote, error)
	// Hold는 쿠폰을 모두 예약하거나 하나도 예약하지 않는다. 같은 주문으로 다시 호출하면 기존 예약의 쿠폰과 기한을 바꾼다.
	Hold(ctx context.Context, cmd HoldCoupons) (model.Hold, []model.LineDiscount, error)
	Release(ctx context.Context, holdID string) error
}

// CampaignUseCase는 운영자가 쿠폰의 조건을 정하고 발급하는 기능이다. 같은 내용으로 여러 번 호출해도 된다.
type CampaignUseCase interface {
	PutGroup(ctx context.Context, group model.Group) error
	PutCampaign(ctx context.Context, campaign model.Campaign) error
	Issue(ctx context.Context, campaignID, memberID string) (model.Coupon, error)
}

// eventID는 중복 처리를 막는 기준이다. holdID가 비어 있으면 쿠폰을 쓰지 않은 주문이다.
type PromotionEventUseCase interface {
	MemberRegistered(ctx context.Context, eventID, memberID string, at time.Time) error
	OrderConfirmed(ctx context.Context, eventID, holdID string) error
	OrderCancelled(ctx context.Context, eventID, holdID string, fully bool) error
}
