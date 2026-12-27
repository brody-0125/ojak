package model

import (
	"testing"
	"time"
)

func TestHoldIsActiveUntilItExpires(t *testing.T) {
	now := time.Now()
	h := Hold{Status: Held, ExpiresAt: now.Add(time.Minute)}
	if !h.Active(now) || h.Active(now.Add(time.Minute)) {
		t.Error("예약은 기한 전까지만 유효해야 한다")
	}
	h.Status = Used
	if h.Active(now) {
		t.Error("사용한 예약은 잔액에서 이미 빠졌다")
	}
}

func TestRestoreNeverExceedsUsedAmount(t *testing.T) {
	h := Hold{Amount: 1000, Status: Used}
	for i, want := range []int64{700, 300, 0} {
		if got := h.Restore(700); got != want {
			t.Errorf("%d번째 복구: %d, 기대 %d", i+1, got, want)
		}
	}
	if h.Restore(-1) != 0 || h.Restored != 1000 {
		t.Errorf("복구한 금액이 %d이다", h.Restored)
	}
}

func TestReward(t *testing.T) {
	if Reward(28099) != 280 {
		t.Error("결제 금액의 1%에서 1원 미만을 버려야 한다")
	}
}
