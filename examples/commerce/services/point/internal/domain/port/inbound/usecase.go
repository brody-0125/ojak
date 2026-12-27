package inbound

import (
	"context"

	"commerce/point/internal/domain/model"
)

type HoldPoints struct {
	OrderID, MemberID string
	Amount            int64
}

type PointUseCase interface {
	// Balance는 예약한 금액을 뺀, 지금 쓸 수 있는 금액이다.
	Balance(ctx context.Context, memberID string) (int64, error)
	Transactions(ctx context.Context, memberID string) ([]model.Transaction, error)
	// Hold는 같은 주문으로 다시 호출하면 기존 예약의 금액과 기한을 바꾼다.
	Hold(ctx context.Context, cmd HoldPoints) (model.Hold, error)
	Release(ctx context.Context, holdID string) error
}

// eventID는 중복 처리를 막는 기준이다. holdID가 비어 있으면 적립금을 쓰지 않은 주문이다.
type PointEventUseCase interface {
	MemberRegistered(ctx context.Context, eventID, memberID string) error
	MemberWithdrawn(ctx context.Context, eventID, memberID string) error
	OrderConfirmed(ctx context.Context, eventID, holdID string) error
	OrderCancelled(ctx context.Context, eventID, holdID string, fully bool, restore int64) error
	OrderCompleted(ctx context.Context, eventID, memberID string, paid int64) error
	// RefundRequested의 restore는 복구할 적립금이다.
	RefundRequested(ctx context.Context, eventID, orderID string, restore int64) error
}
