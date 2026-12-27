package outbound

import (
	"context"

	"commerce/shipping/internal/domain/model"
)

// Tx는 트랜잭션 하나에서 쓰는 저장소다.
type Tx interface {
	FindByPackage(ctx context.Context, packageID string) (*model.Shipment, error)
	LockByTracking(ctx context.Context, trackingNumber string) (*model.Shipment, error)
	Insert(ctx context.Context, s model.Shipment) error
	Save(ctx context.Context, s model.Shipment) error
	InsertPickup(ctx context.Context, claimID, orderID, trackingNumber string) error
	// MarkProcessed는 처음 보는 이벤트면 true를 돌려준다.
	MarkProcessed(ctx context.Context, eventID string) (bool, error)
	PublishStatusChanged(ctx context.Context, s model.Shipment) error
	PublishDelivered(ctx context.Context, s model.Shipment) error
}

type ShipmentStore interface {
	// InTx는 fn이 오류를 돌려주면 전체를 되돌린다.
	InTx(ctx context.Context, fn func(Tx) error) error
	FindByTracking(ctx context.Context, trackingNumber string) (*model.Shipment, error)
	ListMoving(ctx context.Context) ([]string, error)
}

type Carrier interface {
	IssueTracking(ctx context.Context, orderID string, to model.Address) (trackingNumber, labelZPL string, err error)
	RequestPickup(ctx context.Context, orderID string, from model.Address) (trackingNumber string, err error)
	CurrentStatus(ctx context.Context, s model.Shipment) (model.Status, error)
}

type LoadCustomerAddress interface {
	CustomerAddress(ctx context.Context, orderID string) (model.Address, error)
}
