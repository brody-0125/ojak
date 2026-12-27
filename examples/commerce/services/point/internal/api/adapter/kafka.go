package adapter

import (
	"context"
	"encoding/json"
	"fmt"

	"commerce/point/internal/domain/port/inbound"
	"commerce/point/internal/generated/events"
)

// Handler는 생성된 메시지 타입을 여기서 끝내고 domain에는 값만 넘긴다.
func Handler(s inbound.PointEventUseCase) func(ctx context.Context, eventID, topic string, body []byte) error {
	return func(ctx context.Context, id, topic string, body []byte) error {
		switch topic {
		case events.TopicMemberRegistered:
			var e events.MemberRegistered
			if err := json.Unmarshal(body, &e); err != nil {
				return err
			}
			return s.MemberRegistered(ctx, id, e.GetMemberId())
		case events.TopicMemberWithdrawn:
			var e events.MemberWithdrawn
			if err := json.Unmarshal(body, &e); err != nil {
				return err
			}
			return s.MemberWithdrawn(ctx, id, e.GetMemberId())
		case events.TopicOrderConfirmed:
			var e events.OrderConfirmed
			if err := json.Unmarshal(body, &e); err != nil {
				return err
			}
			holds := e.GetHolds()
			return s.OrderConfirmed(ctx, id, holds.GetPointHoldId())
		case events.TopicOrderCancelledV2:
			var e events.OrderCancelledV2
			if err := json.Unmarshal(body, &e); err != nil {
				return err
			}
			holds, refund := e.GetHolds(), e.GetRefund()
			return s.OrderCancelled(ctx, id, holds.GetPointHoldId(), e.GetFullyCancelled(), refund.GetPoint())
		case events.TopicOrderCompleted:
			var e events.OrderCompleted
			if err := json.Unmarshal(body, &e); err != nil {
				return err
			}
			return s.OrderCompleted(ctx, id, e.GetMemberId(), e.GetPaid())
		case events.TopicClaimRefundRequested:
			var e events.ClaimRefundRequested
			if err := json.Unmarshal(body, &e); err != nil {
				return err
			}
			return s.RefundRequested(ctx, id, e.GetOrderId(), e.GetPointRestoreAmount())
		}
		return fmt.Errorf("구독하지 않는 토픽 %s", topic)
	}
}
