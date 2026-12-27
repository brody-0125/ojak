package gateway

import (
	"context"
	"testing"
)

func TestContinue(t *testing.T) {
	const parent = "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-00"
	next := Parent(Continue(context.Background(), parent))
	if next[:35] != parent[:35] || next[52:] != "-00" {
		t.Errorf("추적 번호나 플래그가 이어지지 않음: %s", next)
	}
	if next[36:52] == parent[36:52] {
		t.Error("구간 번호는 새로 만들어야 한다")
	}
	for _, bad := range []string{"", "x", "00-00000000000000000000000000000000-00f067aa0ba902b7-01", "00-4bf92f3577b34da6a3ce929d0e0e4736-0000000000000000-01"} {
		if got := Parent(Continue(context.Background(), bad)); !valid.MatchString(got) || got[3:35] == "00000000000000000000000000000000" || got[:35] == parent[:35] {
			t.Errorf("%q: 새 추적이 아님: %s", bad, got)
		}
	}
}
