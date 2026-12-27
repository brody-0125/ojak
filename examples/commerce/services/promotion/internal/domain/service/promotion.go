package service

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"slices"
	"time"

	"commerce/promotion/internal/domain/model"
	"commerce/promotion/internal/domain/port/inbound"
	"commerce/promotion/internal/domain/port/outbound"
)

type PromotionService struct{ store outbound.CouponStore }

var (
	_ inbound.PromotionUseCase      = (*PromotionService)(nil)
	_ inbound.PromotionEventUseCase = (*PromotionService)(nil)
)

func New(store outbound.CouponStore) *PromotionService { return &PromotionService{store: store} }

func (s *PromotionService) Coupons(ctx context.Context, memberID string) ([]model.Coupon, error) {
	return s.store.Usable(ctx, memberID, time.Now())
}

func (s *PromotionService) Quote(ctx context.Context, lines []model.Line, couponIDs []string) (model.Quote, error) {
	found, err := s.store.FindUnused(ctx, couponIDs, time.Now())
	if err != nil {
		return model.Quote{}, err
	}
	quote, err := model.NewQuote(lines, found)
	if err != nil {
		return model.Quote{}, err
	}
	for _, id := range couponIDs {
		if !slices.ContainsFunc(found, func(c model.Coupon) bool { return c.ID == id }) {
			quote.Coupons = append(quote.Coupons, model.CouponQuote{CouponID: id, Result: model.Unavailable})
		}
	}
	return quote, nil
}

func (s *PromotionService) Hold(ctx context.Context, cmd inbound.HoldCoupons) (model.Hold, []model.LineDiscount, error) {
	var result model.Hold
	var discounts []model.LineDiscount
	err := s.store.InTx(ctx, func(tx outbound.Tx) error {
		now := time.Now().UTC()
		// 쿠폰을 잠그므로 한 쿠폰의 예약은 차례로 처리된다.
		coupons, err := tx.LockCoupons(ctx, cmd.CouponIDs, cmd.OrderID, now)
		if err != nil {
			return err
		}
		if len(coupons) != len(cmd.CouponIDs) {
			return model.ErrCouponUnavailable
		}
		for _, c := range coupons {
			if c.MemberID != cmd.MemberID || !now.Before(c.ExpiresAt) {
				return model.ErrCouponUnavailable
			}
		}
		if len(cmd.Lines) > 0 {
			quote, err := model.NewQuote(cmd.Lines, coupons)
			if err != nil {
				return err
			}
			// 할인도 받지 못하고 쿠폰만 쓰는 주문을 막는다.
			if slices.ContainsFunc(quote.Coupons, func(c model.CouponQuote) bool { return c.Result != model.Applied }) {
				return model.ErrCouponNotApplicable
			}
			discounts = quote.Lines
		}
		hold, err := tx.PutHold(ctx, model.Hold{ID: newID("cph"), OrderID: cmd.OrderID, CouponIDs: cmd.CouponIDs, Status: model.Held, ExpiresAt: now.Add(model.HoldTTL)})
		if err != nil {
			return err
		}
		if hold == nil {
			return model.ErrHoldEnded
		}
		result = *hold
		return nil
	})
	return result, discounts, err
}

func (s *PromotionService) Release(ctx context.Context, holdID string) error {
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

func (s *PromotionService) MemberRegistered(ctx context.Context, eventID, memberID string, at time.Time) error {
	return s.once(ctx, eventID, func(tx outbound.Tx) error {
		_, err := tx.Issue(ctx, model.WelcomeCampaign.Issue(newID("cpn"), memberID, at))
		return err
	})
}

func (s *PromotionService) OrderConfirmed(ctx context.Context, eventID, holdID string) error {
	return s.change(ctx, eventID, holdID, model.Hold.Confirm)
}

// OrderCancelled는 주문을 전부 취소했을 때만 쿠폰을 돌려준다.
func (s *PromotionService) OrderCancelled(ctx context.Context, eventID, holdID string, fully bool) error {
	if !fully {
		return nil
	}
	return s.change(ctx, eventID, holdID, model.Hold.Cancel)
}

func (s *PromotionService) change(ctx context.Context, eventID, holdID string, next func(model.Hold) model.Hold) error {
	if holdID == "" {
		return nil
	}
	return s.once(ctx, eventID, func(tx outbound.Tx) error {
		h, err := tx.LockHold(ctx, holdID)
		if err != nil {
			return err
		}
		if h == nil {
			return model.ErrHoldNotFound
		}
		return tx.SaveHold(ctx, next(*h))
	})
}

func (s *PromotionService) once(ctx context.Context, eventID string, fn func(outbound.Tx) error) error {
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
