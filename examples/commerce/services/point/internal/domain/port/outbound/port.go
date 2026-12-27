package outbound

import (
	"context"
	"time"

	"commerce/point/internal/domain/model"
)

// Tx는 트랜잭션 하나에서 쓰는 저장소다.
type Tx interface {
	// OpenAccount는 이미 있는 계좌를 그대로 둔다.
	OpenAccount(ctx context.Context, memberID string) error
	// LockAccount는 계좌를 잠그고 잔액을 돌려준다. 계좌가 없거나 탈퇴한 회원이면 open이 false다.
	LockAccount(ctx context.Context, memberID string) (balance int64, open bool, err error)
	CloseAccount(ctx context.Context, memberID string) error
	// Record는 내역을 남기고 잔액을 같이 바꾼다.
	Record(ctx context.Context, memberID string, amount int64, reason string) error
	// HeldByOthers는 다른 주문이 예약한 금액의 합이다.
	HeldByOthers(ctx context.Context, memberID, orderID string, now time.Time) (int64, error)
	LockHold(ctx context.Context, holdID string) (*model.Hold, error)
	LockHoldByOrder(ctx context.Context, orderID string) (*model.Hold, error)
	// PutHold는 주문의 예약을 만들거나 금액과 기한을 바꾼다. 이미 쓰거나 취소한 주문이면 nil을 돌려준다.
	PutHold(ctx context.Context, h model.Hold) (*model.Hold, error)
	SaveHold(ctx context.Context, h model.Hold) error
	// MarkProcessed는 처음 보는 이벤트면 true를 돌려준다.
	MarkProcessed(ctx context.Context, eventID string) (bool, error)
}

type PointStore interface {
	// InTx는 fn이 오류를 돌려주면 전체를 되돌린다.
	InTx(ctx context.Context, fn func(Tx) error) error
	Available(ctx context.Context, memberID string, now time.Time) (int64, error)
	Transactions(ctx context.Context, memberID string) ([]model.Transaction, error)
}
