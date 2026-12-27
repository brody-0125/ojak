package inbound

import (
	"context"

	"commerce/shipping/internal/domain/model"
)

type CreateShipment struct {
	OrderID, PackageID string
	Address            model.Address
}

type ShipmentUseCase interface {
	// Create는 같은 packageId로 다시 호출하면 기존 송장을 돌려준다.
	Create(ctx context.Context, cmd CreateShipment) (model.Shipment, error)
	Get(ctx context.Context, trackingNumber string) (model.Shipment, error)
	// AdvanceAll은 배송 중인 송장의 진행 상황을 택배사에서 가져온다.
	AdvanceAll(ctx context.Context) error
}

// eventID는 중복 처리를 막는 기준이다.
type ShipmentEventUseCase interface {
	OutboundShipped(ctx context.Context, eventID string, trackingNumbers []string) error
	ReturnApproved(ctx context.Context, eventID, claimID, orderID string) error
}
