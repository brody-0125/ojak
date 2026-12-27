package service

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"time"

	"commerce/shipping/internal/domain/model"
	"commerce/shipping/internal/domain/port/inbound"
	"commerce/shipping/internal/domain/port/outbound"
)

type ShipmentService struct {
	store     outbound.ShipmentStore
	carrier   outbound.Carrier
	addresses outbound.LoadCustomerAddress
}

var (
	_ inbound.ShipmentUseCase      = (*ShipmentService)(nil)
	_ inbound.ShipmentEventUseCase = (*ShipmentService)(nil)
)

func New(store outbound.ShipmentStore, carrier outbound.Carrier, addresses outbound.LoadCustomerAddress) *ShipmentService {
	return &ShipmentService{store: store, carrier: carrier, addresses: addresses}
}

func (s *ShipmentService) Create(ctx context.Context, cmd inbound.CreateShipment) (model.Shipment, error) {
	var result model.Shipment
	err := s.store.InTx(ctx, func(tx outbound.Tx) error {
		existing, err := tx.FindByPackage(ctx, cmd.PackageID)
		if err != nil {
			return err
		}
		if existing != nil {
			result = *existing
			return nil
		}
		tracking, label, err := s.carrier.IssueTracking(ctx, cmd.OrderID, cmd.Address)
		if err != nil {
			return err
		}
		now := time.Now().UTC()
		result = model.Shipment{
			ID: newID("shp"), OrderID: cmd.OrderID, PackageID: cmd.PackageID, TrackingNumber: tracking, LabelZPL: label,
			Address: cmd.Address, Status: model.LabelCreated, History: []model.Event{{Status: model.LabelCreated, OccurredAt: now}},
		}
		return tx.Insert(ctx, result)
	})
	return result, err
}

func (s *ShipmentService) Get(ctx context.Context, trackingNumber string) (model.Shipment, error) {
	found, err := s.store.FindByTracking(ctx, trackingNumber)
	if err != nil {
		return model.Shipment{}, err
	}
	if found == nil {
		return model.Shipment{}, model.ErrShipmentNotFound
	}
	return *found, nil
}

func (s *ShipmentService) OutboundShipped(ctx context.Context, eventID string, trackingNumbers []string) error {
	return s.store.InTx(ctx, func(tx outbound.Tx) error {
		first, err := tx.MarkProcessed(ctx, eventID)
		if err != nil || !first {
			return err
		}
		for _, n := range trackingNumbers {
			if err := advance(ctx, tx, n, model.InTransit); err != nil {
				return err
			}
		}
		return nil
	})
}

func (s *ShipmentService) ReturnApproved(ctx context.Context, eventID, claimID, orderID string) error {
	// 주소는 이벤트에 담지 않으므로 주문에 물어본다. 응답을 기다리는 동안 DB를 붙잡지 않도록 트랜잭션 밖에서 부른다.
	from, err := s.addresses.CustomerAddress(ctx, orderID)
	if err != nil {
		return err
	}
	return s.store.InTx(ctx, func(tx outbound.Tx) error {
		first, err := tx.MarkProcessed(ctx, eventID)
		if err != nil || !first {
			return err
		}
		tracking, err := s.carrier.RequestPickup(ctx, orderID, from)
		if err != nil {
			return err
		}
		return tx.InsertPickup(ctx, claimID, orderID, tracking)
	})
}

func (s *ShipmentService) AdvanceAll(ctx context.Context) error {
	numbers, err := s.store.ListMoving(ctx)
	if err != nil {
		return err
	}
	for _, n := range numbers {
		found, err := s.store.FindByTracking(ctx, n)
		if err != nil {
			return err
		}
		if found == nil {
			continue
		}
		status, err := s.carrier.CurrentStatus(ctx, *found)
		if err != nil {
			return err
		}
		if err := s.store.InTx(ctx, func(tx outbound.Tx) error { return advance(ctx, tx, n, status) }); err != nil {
			return err
		}
	}
	return nil
}

func advance(ctx context.Context, tx outbound.Tx, trackingNumber string, to model.Status) error {
	shipment, err := tx.LockByTracking(ctx, trackingNumber)
	if err != nil {
		return err
	}
	if shipment == nil {
		return model.ErrShipmentNotFound
	}
	if !shipment.Advance(to, time.Now().UTC()) {
		return nil
	}
	if err := tx.Save(ctx, *shipment); err != nil {
		return err
	}
	if to == model.Delivered {
		if err := tx.PublishDelivered(ctx, *shipment); err != nil {
			return err
		}
	}
	return tx.PublishStatusChanged(ctx, *shipment)
}

func newID(prefix string) string {
	b := make([]byte, 12)
	_, _ = rand.Read(b)
	return prefix + "_" + hex.EncodeToString(b)
}
