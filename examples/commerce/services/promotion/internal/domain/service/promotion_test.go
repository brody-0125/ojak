package service

import (
	"context"
	"errors"
	"slices"
	"testing"
	"time"

	"commerce/promotion/internal/domain/model"
	"commerce/promotion/internal/domain/port/inbound"
	"commerce/promotion/internal/domain/port/outbound"
)

// memory는 저장소와 트랜잭션을 함께 대신한다. 되돌리기는 흉내 내지 않는다.
type memory struct {
	coupons   map[string]model.Coupon
	holds     map[string]model.Hold
	processed map[string]bool
}

func (m *memory) InTx(_ context.Context, fn func(outbound.Tx) error) error { return fn(m) }
func (m *memory) free(id, exceptOrder string, now time.Time) bool {
	for _, h := range m.holds {
		if slices.Contains(h.CouponIDs, id) && h.OrderID != exceptOrder && (h.Status == model.Used || h.Active(now)) {
			return false
		}
	}
	return true
}
func (m *memory) Usable(_ context.Context, member string, now time.Time) (found []model.Coupon, _ error) {
	for _, c := range m.coupons {
		if c.MemberID == member && now.Before(c.ExpiresAt) && m.free(c.ID, "", now) {
			found = append(found, c)
		}
	}
	return found, nil
}
func (m *memory) FindUnused(_ context.Context, ids []string, now time.Time) (found []model.Coupon, _ error) {
	for _, id := range ids {
		c, ok := m.coupons[id]
		used := false
		for _, h := range m.holds {
			used = used || slices.Contains(h.CouponIDs, id) && h.Status == model.Used
		}
		if ok && !used && now.Before(c.ExpiresAt) {
			found = append(found, c)
		}
	}
	return found, nil
}
func (m *memory) Issue(_ context.Context, c model.Coupon) (model.Coupon, error) {
	for _, issued := range m.coupons {
		if issued.MemberID == c.MemberID && issued.Campaign.ID == c.Campaign.ID {
			return issued, nil
		}
	}
	m.coupons[c.ID] = c
	return c, nil
}
func (m *memory) LockCoupons(_ context.Context, ids []string, orderID string, now time.Time) (found []model.Coupon, _ error) {
	for _, id := range ids {
		if c, ok := m.coupons[id]; ok && m.free(id, orderID, now) {
			found = append(found, c)
		}
	}
	return found, nil
}
func (m *memory) PutHold(ctx context.Context, h model.Hold) (*model.Hold, error) {
	for _, old := range m.holds {
		if old.OrderID == h.OrderID {
			if old.Status != model.Held && old.Status != model.Released {
				return nil, nil
			}
			h.ID = old.ID
		}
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

// 가입 쿠폰을 받아 주문 하나가 예약한다.
func held(t *testing.T) (*PromotionService, *memory, model.Hold) {
	t.Helper()
	m := &memory{coupons: map[string]model.Coupon{}, holds: map[string]model.Hold{}, processed: map[string]bool{}}
	s := New(m)
	ok(t, s.MemberRegistered(ctx, "join", "mem", time.Now()))
	ok(t, s.MemberRegistered(ctx, "join-again", "mem", time.Now()))
	coupons, _ := s.Coupons(ctx, "mem")
	if len(coupons) != 1 {
		t.Fatalf("가입 쿠폰은 한 번만 준다: %d장", len(coupons))
	}
	h, _, err := s.Hold(ctx, inbound.HoldCoupons{OrderID: "ord", MemberID: "mem", CouponIDs: []string{coupons[0].ID}})
	ok(t, err)
	return s, m, h
}

func usable(t *testing.T, s *PromotionService, h model.Hold, want bool) {
	t.Helper()
	if coupons, _ := s.Coupons(ctx, "mem"); (len(coupons) == 1) != want {
		t.Errorf("쿠폰 %d장. 쓸 수 있어야 하는지: %v", len(coupons), want)
	}
}

func discount(t *testing.T, s *PromotionService, h model.Hold, want int64) {
	t.Helper()
	if quote, _ := s.Quote(ctx, []model.Line{{Quantity: 1, UnitPrice: 10000}}, h.CouponIDs); quote.Discount != want {
		t.Errorf("할인 %d원, 기대 %d원", quote.Discount, want)
	}
}

// 예약하고 끊긴 주문을 같은 번호로 다시 보내도 처음과 같은 금액으로 계산하고 예약해야 한다.
func TestSameOrderCanQuoteAndHoldAgain(t *testing.T) {
	s, _, h := held(t)
	hold := func() (model.Hold, error) {
		h, _, err := s.Hold(ctx, inbound.HoldCoupons{OrderID: "ord", MemberID: "mem", CouponIDs: h.CouponIDs})
		return h, err
	}
	discount(t, s, h, 3000)
	ok(t, s.Release(ctx, h.ID))
	again, err := hold()
	if err != nil || again.ID != h.ID {
		t.Errorf("취소한 예약을 다시 잡아야 한다: %v %v", again, err)
	}
	ok(t, s.OrderConfirmed(ctx, "e1", h.ID))
	discount(t, s, h, 0)
	if _, err := hold(); !errors.Is(err, model.ErrHoldEnded) {
		t.Errorf("이미 쓴 주문은 다시 예약할 수 없다: %v", err)
	}
}

func TestOnlyOneOrderCanHoldACoupon(t *testing.T) {
	s, _, h := held(t)
	usable(t, s, h, false)
	again, _, err := s.Hold(ctx, inbound.HoldCoupons{OrderID: "ord", MemberID: "mem", CouponIDs: []string{h.CouponIDs[0]}})
	if err != nil || again.ID != h.ID {
		t.Errorf("같은 주문은 같은 예약을 돌려줘야 한다: %v %v", again, err)
	}
	for _, cmd := range []inbound.HoldCoupons{{OrderID: "ord-2", MemberID: "mem", CouponIDs: []string{h.CouponIDs[0]}}, {OrderID: "ord-3", MemberID: "other", CouponIDs: []string{h.CouponIDs[0]}}, {OrderID: "ord-4", MemberID: "mem", CouponIDs: []string{"none"}}} {
		if _, _, err := s.Hold(ctx, cmd); !errors.Is(err, model.ErrCouponUnavailable) {
			t.Errorf("%+v: %v", cmd, err)
		}
	}
	ok(t, s.Release(ctx, h.ID))
	usable(t, s, h, true)
}

func TestExpiredHoldFreesTheCoupon(t *testing.T) {
	s, m, h := held(t)
	h.ExpiresAt = time.Now().Add(-time.Second)
	m.holds[h.ID] = h
	usable(t, s, h, true)
	ok(t, s.OrderConfirmed(ctx, "late", h.ID))
	usable(t, s, h, false)
}

func TestCouponReturnsOnlyWhenOrderIsFullyCancelled(t *testing.T) {
	s, _, h := held(t)
	ok(t, s.OrderConfirmed(ctx, "e1", h.ID))
	if err := s.Release(ctx, h.ID); !errors.Is(err, model.ErrHoldNotFound) {
		t.Errorf("사용한 쿠폰은 예약 취소로 돌려줄 수 없다: %v", err)
	}
	ok(t, s.OrderCancelled(ctx, "e2", h.ID, false))
	usable(t, s, h, false)
	ok(t, s.OrderCancelled(ctx, "e3", h.ID, true))
	usable(t, s, h, true)
}

func TestLateConfirmDoesNotUseCancelledCoupon(t *testing.T) {
	s, _, h := held(t)
	ok(t, s.OrderCancelled(ctx, "e1", h.ID, true))
	ok(t, s.OrderConfirmed(ctx, "e2", h.ID))
	usable(t, s, h, true)
	if err := s.OrderConfirmed(ctx, "e3", "cph_none"); !errors.Is(err, model.ErrHoldNotFound) {
		t.Errorf("모르는 예약의 확정은 실패 토픽으로 가야 한다: %v", err)
	}
	ok(t, s.OrderConfirmed(ctx, "e4", ""))
}

// 할인도 받지 못하면서 쿠폰만 쓰는 주문은 예약하지 않는다. 하나라도 쓸 수 없으면 모두 예약하지 않는다.
func TestHoldRejectsCouponsThatDoNotApply(t *testing.T) {
	s, m, h := held(t)
	ok(t, s.Release(ctx, h.ID))
	seller := model.WelcomeCampaign
	seller.ID, seller.Tier, seller.SellerRate, seller.Target = "SELLER", model.First, 50, model.Target{Type: model.TargetSeller, ID: "S1"}
	m.coupons["cpn-seller"] = seller.Issue("cpn-seller", "mem", time.Now())
	ids := []string{h.CouponIDs[0], "cpn-seller"}
	hold := func(sellerID string, coupons ...string) ([]model.LineDiscount, error) {
		_, lines, err := s.Hold(ctx, inbound.HoldCoupons{OrderID: "ord-2", MemberID: "mem", CouponIDs: coupons,
			Lines: []model.Line{{SkuID: "sku", SellerID: sellerID, Quantity: 1, UnitPrice: 10000}}})
		return lines, err
	}
	if _, err := hold("", ids...); !errors.Is(err, model.ErrCouponNotApplicable) {
		t.Errorf("대상이 아닌 쿠폰: %v", err)
	}
	if _, err := hold("S1", append(ids, "none")...); !errors.Is(err, model.ErrCouponUnavailable) {
		t.Errorf("없는 쿠폰: %v", err)
	}
	if left, _ := s.Coupons(ctx, "mem"); len(left) != 2 {
		t.Errorf("거절한 주문이 쿠폰을 예약했다: %d장 남음", len(left))
	}
	if lines, err := hold("S1", ids...); err != nil || lines[0] != (model.LineDiscount{SkuID: "sku", Total: 6000, Seller: 1500}) {
		t.Errorf("예약: %+v %v", lines, err)
	}
}
