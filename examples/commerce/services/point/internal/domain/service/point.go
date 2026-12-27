package service

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"time"

	"commerce/point/internal/domain/model"
	"commerce/point/internal/domain/port/inbound"
	"commerce/point/internal/domain/port/outbound"
)

type PointService struct{ store outbound.PointStore }

var (
	_ inbound.PointUseCase      = (*PointService)(nil)
	_ inbound.PointEventUseCase = (*PointService)(nil)
)

func New(store outbound.PointStore) *PointService { return &PointService{store: store} }

func (s *PointService) Balance(ctx context.Context, memberID string) (int64, error) {
	return s.store.Available(ctx, memberID, time.Now())
}

func (s *PointService) Transactions(ctx context.Context, memberID string) ([]model.Transaction, error) {
	return s.store.Transactions(ctx, memberID)
}

func (s *PointService) Hold(ctx context.Context, cmd inbound.HoldPoints) (model.Hold, error) {
	var result model.Hold
	err := s.store.InTx(ctx, func(tx outbound.Tx) error {
		// 계좌를 잠그므로 한 회원의 예약은 차례로 처리된다.
		balance, open, err := tx.LockAccount(ctx, cmd.MemberID)
		if err != nil {
			return err
		}
		if !open {
			return model.ErrInsufficientPoints
		}
		now := time.Now().UTC()
		held, err := tx.HeldByOthers(ctx, cmd.MemberID, cmd.OrderID, now)
		if err != nil {
			return err
		}
		if balance-held < cmd.Amount {
			return model.ErrInsufficientPoints
		}
		hold, err := tx.PutHold(ctx, model.Hold{ID: newID("pth"), OrderID: cmd.OrderID, MemberID: cmd.MemberID, Amount: cmd.Amount, Status: model.Held, ExpiresAt: now.Add(model.HoldTTL)})
		if err != nil {
			return err
		}
		if hold == nil {
			return model.ErrHoldEnded
		}
		result = *hold
		return nil
	})
	return result, err
}

func (s *PointService) Release(ctx context.Context, holdID string) error {
	return s.store.InTx(ctx, func(tx outbound.Tx) error {
		h, err := tx.LockHold(ctx, holdID)
		if err != nil {
			return err
		}
		if h == nil || h.Status == model.Used || h.Status == model.Cancelled {
			return model.ErrHoldNotFound
		}
		h.Status = model.Released
		return tx.SaveHold(ctx, *h)
	})
}

func (s *PointService) MemberRegistered(ctx context.Context, eventID, memberID string) error {
	return s.once(ctx, eventID, func(tx outbound.Tx) error { return tx.OpenAccount(ctx, memberID) })
}

func (s *PointService) MemberWithdrawn(ctx context.Context, eventID, memberID string) error {
	return s.once(ctx, eventID, func(tx outbound.Tx) error {
		balance, open, err := tx.LockAccount(ctx, memberID)
		if err != nil || !open {
			return err
		}
		if balance != 0 {
			if err := tx.Record(ctx, memberID, -balance, "탈퇴로 소멸"); err != nil {
				return err
			}
		}
		return tx.CloseAccount(ctx, memberID)
	})
}

func (s *PointService) OrderConfirmed(ctx context.Context, eventID, holdID string) error {
	if holdID == "" {
		return nil
	}
	return s.once(ctx, eventID, func(tx outbound.Tx) error {
		h, err := lockHold(ctx, tx, holdID)
		if err != nil {
			return err
		}
		return use(ctx, tx, h)
	})
}

// 취소와 확정은 토픽이 달라 취소가 먼저 올 수 있다. 전부 취소했으면 예약을 풀어 뒤늦은 확정이 적립금을 쓰지 못하게 한다.
func (s *PointService) OrderCancelled(ctx context.Context, eventID, holdID string, fully bool, restore int64) error {
	if holdID == "" {
		return nil
	}
	return s.once(ctx, eventID, func(tx outbound.Tx) error {
		h, err := lockHold(ctx, tx, holdID)
		if err != nil {
			return err
		}
		if fully && h.Status != model.Used {
			h.Status = model.Cancelled
			return tx.SaveHold(ctx, *h)
		}
		return giveBack(ctx, tx, h, restore, "주문 취소로 복구")
	})
}

func (s *PointService) RefundRequested(ctx context.Context, eventID, orderID string, restore int64) error {
	return s.once(ctx, eventID, func(tx outbound.Tx) error {
		if restore == 0 {
			return nil
		}
		h, err := tx.LockHoldByOrder(ctx, orderID)
		if err != nil {
			return err
		}
		if h == nil {
			return model.ErrHoldNotFound
		}
		return giveBack(ctx, tx, h, restore, "반품으로 복구")
	})
}

// OrderCompleted는 결제 금액만큼 적립한다. 이벤트의 paid에는 취소하거나 반품한 금액이 이미 빠져 있다.
func (s *PointService) OrderCompleted(ctx context.Context, eventID, memberID string, paid int64) error {
	return s.once(ctx, eventID, func(tx outbound.Tx) error {
		if err := tx.OpenAccount(ctx, memberID); err != nil {
			return err
		}
		return record(ctx, tx, memberID, model.Reward(paid), "구매 적립")
	})
}

// use는 예약한 적립금을 잔액에서 뺀다. 기한이 지난 사이에 다른 주문에 썼으면 잔액이 음수가 된다.
func use(ctx context.Context, tx outbound.Tx, h *model.Hold) error {
	if !h.Use() {
		return nil
	}
	if err := tx.SaveHold(ctx, *h); err != nil {
		return err
	}
	return record(ctx, tx, h.MemberID, -h.Amount, "주문에 사용")
}

// giveBack은 사용한 적립금을 돌려준다. 확정 이벤트보다 먼저 왔으면 사용으로 바꾼 뒤 돌려준다.
func giveBack(ctx context.Context, tx outbound.Tx, h *model.Hold, amount int64, reason string) error {
	if h.Status == model.Cancelled {
		return nil
	}
	if err := use(ctx, tx, h); err != nil {
		return err
	}
	restored := h.Restore(amount)
	if err := tx.SaveHold(ctx, *h); err != nil {
		return err
	}
	return record(ctx, tx, h.MemberID, restored, reason)
}

// record는 탈퇴한 회원의 계좌를 바꾸지 않는다.
func record(ctx context.Context, tx outbound.Tx, memberID string, amount int64, reason string) error {
	_, open, err := tx.LockAccount(ctx, memberID)
	if err != nil || !open || amount == 0 {
		return err
	}
	return tx.Record(ctx, memberID, amount, reason)
}

func lockHold(ctx context.Context, tx outbound.Tx, holdID string) (*model.Hold, error) {
	h, err := tx.LockHold(ctx, holdID)
	if err == nil && h == nil {
		err = model.ErrHoldNotFound
	}
	return h, err
}

func (s *PointService) once(ctx context.Context, eventID string, fn func(outbound.Tx) error) error {
	return s.store.InTx(ctx, func(tx outbound.Tx) error {
		first, err := tx.MarkProcessed(ctx, eventID)
		if err != nil || !first {
			return err
		}
		return fn(tx)
	})
}

func newID(prefix string) string {
	b := make([]byte, 12)
	_, _ = rand.Read(b)
	return prefix + "_" + hex.EncodeToString(b)
}
