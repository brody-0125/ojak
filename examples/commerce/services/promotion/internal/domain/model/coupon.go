package model

import (
	"errors"
	"time"
)

var (
	ErrCouponUnavailable   = errors.New("쓸 수 없는 쿠폰입니다.")
	ErrCouponNotApplicable = errors.New("적용할 상품이 없거나 최소 주문 금액에 못 미친 쿠폰이 있습니다.")
	ErrHoldEnded           = errors.New("이미 끝난 쿠폰 예약입니다.")
	ErrHoldNotFound        = errors.New("취소할 수 있는 쿠폰 예약이 없습니다.")
)

// HoldTTL은 주문이 확정되지 않은 예약을 유지하는 시간이다. 결제 기한보다 길어야 한다.
const HoldTTL = 20 * time.Minute

type HoldStatus string

const (
	Held      HoldStatus = "HELD"
	Released  HoldStatus = "RELEASED" // 주문이 예약을 취소했다. 같은 주문이 다시 예약할 수 있다.
	Used      HoldStatus = "USED"
	Cancelled HoldStatus = "CANCELLED" // 주문을 취소해 쿠폰을 돌려줬다.
)

// Hold는 주문 하나가 함께 쓰기로 한 쿠폰이다. 주문마다 하나만 있다.
type Hold struct {
	ID, OrderID string
	CouponIDs   []string
	Status      HoldStatus
	ExpiresAt   time.Time
}

// Active는 다른 주문이 쿠폰을 쓰지 못하게 막는 예약인지 알려 준다. 기한이 지나면 따로 처리하지 않아도 쿠폰을 다시 쓸 수 있다.
func (h Hold) Active(now time.Time) bool { return h.Status == Held && now.Before(h.ExpiresAt) }

// Confirm은 예약을 사용으로 바꾼다. 기한이 지났거나 예약을 취소했어도 결제가 끝난 주문이므로 바꾼다. 주문 취소가 먼저 왔으면 그대로 둔다.
func (h Hold) Confirm() Hold {
	if h.Status == Held || h.Status == Released {
		h.Status = Used
	}
	return h
}

// Cancel은 쿠폰을 돌려준다. 확정보다 취소가 먼저 와도 뒤늦은 확정이 쿠폰을 쓰지 못한다.
func (h Hold) Cancel() Hold {
	h.Status = Cancelled
	return h
}
