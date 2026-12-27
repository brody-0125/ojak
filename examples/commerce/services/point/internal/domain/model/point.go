package model

import (
	"errors"
	"time"
)

var (
	ErrInsufficientPoints = errors.New("적립금이 부족합니다.")
	ErrHoldEnded          = errors.New("이미 끝난 적립금 예약입니다.")
	ErrHoldNotFound       = errors.New("취소할 수 있는 적립금 예약이 없습니다.")
)

// HoldTTL은 주문이 확정되지 않은 예약을 유지하는 시간이다. 결제 기한보다 길어야 한다.
const HoldTTL = 20 * time.Minute

type HoldStatus string

const (
	Held      HoldStatus = "HELD"
	Released  HoldStatus = "RELEASED" // 주문이 예약을 취소했다. 같은 주문이 다시 예약할 수 있다.
	Used      HoldStatus = "USED"
	Cancelled HoldStatus = "CANCELLED" // 쓰기 전에 주문을 취소했다.
)

// Hold는 주문 하나가 쓰기로 한 적립금이다. 주문마다 하나만 있다.
type Hold struct {
	ID, OrderID, MemberID string
	Amount                int64
	Restored              int64 // 취소와 반품으로 돌려준 금액
	Status                HoldStatus
	ExpiresAt             time.Time
}

// Active는 잔액에서 빼 두어야 하는 예약인지 알려 준다. 기한이 지나면 따로 처리하지 않아도 잔액이 돌아온다.
func (h Hold) Active(now time.Time) bool { return h.Status == Held && now.Before(h.ExpiresAt) }

// Use는 예약을 사용으로 바꾸고 처음 바꿨는지 알려 준다. 기한이 지났거나 예약을 취소했어도 결제가 끝난 주문이므로 바꾼다.
// 주문 취소가 먼저 왔으면 바꾸지 않는다.
func (h *Hold) Use() bool {
	if h.Status != Held && h.Status != Released {
		return false
	}
	h.Status = Used
	return true
}

// Restore는 돌려줄 금액을 정한다. 사용한 금액보다 많이 돌려주지 않는다.
func (h *Hold) Restore(amount int64) int64 {
	restored := max(0, min(amount, h.Amount-h.Restored))
	h.Restored += restored
	return restored
}

// Reward는 구매 확정 때 쌓는 적립금이다. 실제로 결제한 금액의 1%이고 1원 미만은 버린다.
func Reward(paid int64) int64 { return paid / 100 }

// Transaction은 적립금 내역 한 줄이다. 내역의 합은 잔액과 같다.
type Transaction struct {
	Amount    int64
	Reason    string
	CreatedAt time.Time
}
