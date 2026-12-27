package model

import (
	"errors"
	"time"
)

type Status string

const (
	LabelCreated   Status = "LABEL_CREATED"
	InTransit      Status = "IN_TRANSIT"
	OutForDelivery Status = "OUT_FOR_DELIVERY"
	Delivered      Status = "DELIVERED"
)

var ErrShipmentNotFound = errors.New("송장이 없습니다")

var order = map[Status]int{LabelCreated: 0, InTransit: 1, OutForDelivery: 2, Delivered: 3}

type Address struct {
	Recipient, Phone, PostalCode, Line1, Line2 string
}

type Event struct {
	Status     Status
	OccurredAt time.Time
}

type Shipment struct {
	ID, OrderID, PackageID, TrackingNumber, LabelZPL string
	Address                                          Address
	Status                                           Status
	History                                          []Event
}

// Advance는 배송 단계를 앞으로만 옮긴다. 늦게 도착한 이전 단계는 무시한다.
func (s *Shipment) Advance(to Status, at time.Time) bool {
	if order[to] <= order[s.Status] {
		return false
	}
	s.Status = to
	s.History = append(s.History, Event{Status: to, OccurredAt: at})
	return true
}

func Next(s Status) (Status, bool) {
	switch s {
	case InTransit:
		return OutForDelivery, true
	case OutForDelivery:
		return Delivered, true
	}
	return "", false
}
