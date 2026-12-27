package model

import (
	"testing"
	"time"
)

func TestAdvanceNeverGoesBack(t *testing.T) {
	s := Shipment{Status: OutForDelivery}
	if s.Advance(InTransit, time.Now()) || s.Status != OutForDelivery {
		t.Fatal("이전 단계로 돌아가면 안 된다")
	}
	if !s.Advance(Delivered, time.Now()) || len(s.History) != 1 {
		t.Fatal("다음 단계로 옮기고 이력을 남겨야 한다")
	}
}
