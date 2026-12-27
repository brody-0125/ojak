package service

import (
	"context"
	"errors"
	"testing"
	"time"

	"commerce/point/internal/domain/model"
	"commerce/point/internal/domain/port/inbound"
	"commerce/point/internal/domain/port/outbound"
)

// memory는 저장소와 트랜잭션을 함께 대신한다. 되돌리기는 흉내 내지 않는다.
type memory struct {
	balance   map[string]int64
	closed    map[string]bool
	holds     map[string]model.Hold
	processed map[string]bool
	entries   []model.Transaction
}

func newService() (*PointService, *memory) {
	m := &memory{balance: map[string]int64{}, closed: map[string]bool{}, holds: map[string]model.Hold{}, processed: map[string]bool{}}
	return New(m), m
}

func (m *memory) InTx(_ context.Context, fn func(outbound.Tx) error) error { return fn(m) }
func (m *memory) Available(_ context.Context, id string, now time.Time) (int64, error) {
	return m.balance[id] - m.held(id, "", now), nil
}
func (m *memory) Transactions(context.Context, string) ([]model.Transaction, error) {
	return m.entries, nil
}
func (m *memory) OpenAccount(_ context.Context, id string) error {
	m.balance[id] += 0
	return nil
}
func (m *memory) LockAccount(_ context.Context, id string) (int64, bool, error) {
	balance, ok := m.balance[id]
	return balance, ok && !m.closed[id], nil
}
func (m *memory) CloseAccount(_ context.Context, id string) error { m.closed[id] = true; return nil }
func (m *memory) Record(_ context.Context, id string, amount int64, reason string) error {
	m.balance[id] += amount
	m.entries = append(m.entries, model.Transaction{Amount: amount, Reason: reason})
	return nil
}
func (m *memory) held(id, exceptOrder string, now time.Time) (sum int64) {
	for _, h := range m.holds {
		if h.MemberID == id && h.OrderID != exceptOrder && h.Active(now) {
			sum += h.Amount
		}
	}
	return sum
}
func (m *memory) HeldByOthers(_ context.Context, id, orderID string, now time.Time) (int64, error) {
	return m.held(id, orderID, now), nil
}
func (m *memory) LockHoldByOrder(_ context.Context, orderID string) (*model.Hold, error) {
	for _, h := range m.holds {
		if h.OrderID == orderID {
			return &h, nil
		}
	}
	return nil, nil
}
func (m *memory) PutHold(ctx context.Context, h model.Hold) (*model.Hold, error) {
	if old, _ := m.LockHoldByOrder(ctx, h.OrderID); old != nil {
		if old.Status != model.Held && old.Status != model.Released {
			return nil, nil
		}
		h.ID = old.ID
	}
	return &h, m.SaveHold(ctx, h)
}
func (m *memory) LockHold(_ context.Context, id string) (*model.Hold, error) {
	if h, ok := m.holds[id]; ok {
		return &h, nil
	}
	return nil, nil
}
func (m *memory) SaveHold(_ context.Context, h model.Hold) error { m.holds[h.ID] = h; return nil }
func (m *memory) MarkProcessed(_ context.Context, id string) (bool, error) {
	first := !m.processed[id]
	m.processed[id] = true
	return first, nil
}

var ctx = context.Background()

func ok(t *testing.T, err error) {
	t.Helper()
	if err != nil {
		t.Fatal(err)
	}
}

// 회원에게 5,000원을 쌓고 1,000원을 예약한다.
func held(t *testing.T) (*PointService, *memory, model.Hold) {
	t.Helper()
	s, m := newService()
	ok(t, s.MemberRegistered(ctx, "e-join", "mem"))
	ok(t, s.OrderCompleted(ctx, "e-reward", "mem", 500_000))
	h, err := s.Hold(ctx, inbound.HoldPoints{OrderID: "ord", MemberID: "mem", Amount: 1000})
	ok(t, err)
	return s, m, h
}

func expect(t *testing.T, s *PointService, want int64) {
	t.Helper()
	if got, _ := s.Balance(ctx, "mem"); got != want {
		t.Errorf("쓸 수 있는 적립금이 %d이다. 기대 %d", got, want)
	}
}

func TestHoldReducesBalanceAndIsIdempotent(t *testing.T) {
	s, _, h := held(t)
	expect(t, s, 4000)
	again, err := s.Hold(ctx, inbound.HoldPoints{OrderID: "ord", MemberID: "mem", Amount: 1000})
	if err != nil || again.ID != h.ID {
		t.Errorf("같은 주문은 같은 예약을 돌려줘야 한다: %v %v", again, err)
	}
	if _, err := s.Hold(ctx, inbound.HoldPoints{OrderID: "ord-2", MemberID: "mem", Amount: 4001}); !errors.Is(err, model.ErrInsufficientPoints) {
		t.Errorf("예약한 금액을 뺀 잔액으로 판단해야 한다: %v", err)
	}
	ok(t, s.Release(ctx, h.ID))
	ok(t, s.Release(ctx, h.ID))
	expect(t, s, 5000)
}

func TestSameOrderCanHoldAgainWithAnotherAmount(t *testing.T) {
	s, _, h := held(t)
	again, err := s.Hold(ctx, inbound.HoldPoints{OrderID: "ord", MemberID: "mem", Amount: 5000})
	if err != nil || again.ID != h.ID {
		t.Errorf("자기 예약은 잔액 판단에서 빼야 한다: %v %v", again, err)
	}
	ok(t, s.Release(ctx, h.ID))
	_, err = s.Hold(ctx, inbound.HoldPoints{OrderID: "ord", MemberID: "mem", Amount: 200})
	ok(t, err)
	expect(t, s, 4800)
	ok(t, s.OrderConfirmed(ctx, "e1", h.ID))
	if _, err := s.Hold(ctx, inbound.HoldPoints{OrderID: "ord", MemberID: "mem", Amount: 200}); !errors.Is(err, model.ErrHoldEnded) {
		t.Errorf("이미 쓴 주문은 다시 예약할 수 없다: %v", err)
	}
}

// 같은 주문 요청 두 개가 겹치면 실패한 쪽이 성공한 쪽의 예약을 취소할 수 있다.
func TestConfirmUsesReleasedHold(t *testing.T) {
	s, _, h := held(t)
	ok(t, s.Release(ctx, h.ID))
	ok(t, s.OrderConfirmed(ctx, "e1", h.ID))
	expect(t, s, 4000)
}

func TestExpiredHoldReturnsPointsButLateConfirmStillUsesThem(t *testing.T) {
	s, m, h := held(t)
	h.ExpiresAt = time.Now().Add(-time.Second)
	m.holds[h.ID] = h
	expect(t, s, 5000)
	ok(t, s.OrderConfirmed(ctx, "e1", h.ID))
	expect(t, s, 4000)
}

func TestConfirmThenRefundsRestoreUpToUsedAmount(t *testing.T) {
	s, m, h := held(t)
	ok(t, s.OrderConfirmed(ctx, "e1", h.ID))
	ok(t, s.OrderConfirmed(ctx, "e1", h.ID))
	expect(t, s, 4000)
	ok(t, s.OrderCancelled(ctx, "e2", h.ID, false, 400))
	ok(t, s.RefundRequested(ctx, "e3", "ord", 500))
	ok(t, s.RefundRequested(ctx, "e3", "ord", 500))
	expect(t, s, 4900)
	ok(t, s.RefundRequested(ctx, "e4", "ord", 500))
	expect(t, s, 5000)
	var sum int64
	for _, e := range m.entries {
		sum += e.Amount
	}
	if sum != m.balance["mem"] {
		t.Errorf("내역의 합 %d과 잔액 %d이 다르다", sum, m.balance["mem"])
	}
}

func TestCancelBeforeConfirm(t *testing.T) {
	t.Run("전부 취소하면 뒤늦은 확정을 무시한다", func(t *testing.T) {
		s, _, h := held(t)
		ok(t, s.OrderCancelled(ctx, "e1", h.ID, true, 1000))
		ok(t, s.OrderConfirmed(ctx, "e2", h.ID))
		expect(t, s, 5000)
	})
	t.Run("일부 취소면 사용한 뒤 그만큼 돌려준다", func(t *testing.T) {
		s, _, h := held(t)
		ok(t, s.OrderCancelled(ctx, "e1", h.ID, false, 300))
		ok(t, s.OrderConfirmed(ctx, "e2", h.ID))
		expect(t, s, 4300)
	})
}

func TestWithdrawnMemberKeepsNoPoints(t *testing.T) {
	s, _, h := held(t)
	ok(t, s.OrderConfirmed(ctx, "e1", h.ID))
	ok(t, s.MemberWithdrawn(ctx, "e2", "mem"))
	ok(t, s.RefundRequested(ctx, "e3", "ord", 1000))
	expect(t, s, 0)
	if _, err := s.Hold(ctx, inbound.HoldPoints{OrderID: "ord-2", MemberID: "mem", Amount: 1}); !errors.Is(err, model.ErrInsufficientPoints) {
		t.Errorf("탈퇴한 회원은 예약할 수 없다: %v", err)
	}
}

func TestUnknownHoldIsAnError(t *testing.T) {
	s, _, _ := held(t)
	if err := s.OrderConfirmed(ctx, "e1", "pth_none"); !errors.Is(err, model.ErrHoldNotFound) {
		t.Errorf("모르는 예약의 확정은 실패 토픽으로 가야 한다: %v", err)
	}
	ok(t, s.OrderConfirmed(ctx, "e2", ""))
	ok(t, s.RefundRequested(ctx, "e3", "ord-none", 0))
}

func TestRewardUsesPaidAsSent(t *testing.T) {
	s, _, _ := held(t)
	// order가 보내는 paid에는 취소하거나 반품한 금액이 이미 빠져 있다(Order.netPaid).
	ok(t, s.OrderCompleted(ctx, "e3", "mem", 20_000))
	expect(t, s, 4200)
}
