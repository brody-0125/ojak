package adapter

import (
	"context"
	"encoding/json"
	"fmt"

	"google.golang.org/protobuf/proto"

	"commerce/shipping/internal/domain/port/inbound"
	"commerce/shipping/internal/generated/events"
	"commerce/shipping/internal/generated/events/wmsv1"
)

// Handler는 생성된 메시지 타입을 여기서 끝내고 domain에는 값만 넘긴다.
func Handler(s inbound.ShipmentEventUseCase) func(ctx context.Context, eventID, topic string, body []byte) error {
	return func(ctx context.Context, id, topic string, body []byte) error {
		switch topic {
		case events.TopicWmsOutboundShipped:
			var e wmsv1.OutboundShipped
			if err := proto.Unmarshal(body, &e); err != nil {
				return err
			}
			var numbers []string
			for _, p := range e.GetPackages() {
				numbers = append(numbers, p.GetTrackingNumber())
			}
			return s.OutboundShipped(ctx, id, numbers)
		case events.TopicClaimReturnApproved:
			var e events.ClaimReturnApproved
			if err := json.Unmarshal(body, &e); err != nil {
				return err
			}
			return s.ReturnApproved(ctx, id, e.GetClaimId(), e.GetOrderId())
		}
		return fmt.Errorf("구독하지 않는 토픽 %s", topic)
	}
}
