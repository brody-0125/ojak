// Package carrier는 택배사 API를 대신하는 모의 구현이다.
package carrier

import (
	"context"
	"fmt"
	"math/rand/v2"
	"time"

	"github.com/redis/go-redis/v9"

	"commerce/shipping/internal/domain/model"
	"commerce/shipping/internal/domain/port/outbound"
)

const callsPerSecond = 50

type Simulator struct {
	redis *redis.Client
	step  time.Duration
}

var _ outbound.Carrier = (*Simulator)(nil)

func NewSimulator(r *redis.Client, step time.Duration) *Simulator {
	return &Simulator{redis: r, step: step}
}

func (c *Simulator) IssueTracking(ctx context.Context, orderID string, _ model.Address) (string, string, error) {
	if err := c.throttle(ctx); err != nil {
		return "", "", err
	}
	n := fmt.Sprintf("60%011d", rand.Int64N(100_000_000_000))
	return n, fmt.Sprintf("^XA^FO50,50^BCN,100^FD%s^FS^FO50,180^FD%s^FS^XZ", n, orderID), nil
}

// RequestPickup은 고객 주소로 반품 회수를 신청한다.
func (c *Simulator) RequestPickup(ctx context.Context, orderID string, from model.Address) (string, error) {
	n, _, err := c.IssueTracking(ctx, orderID, from)
	return n, err
}

// CurrentStatus는 단계마다 step만큼 지나면 다음 단계로 넘어갔다고 답한다.
func (c *Simulator) CurrentStatus(ctx context.Context, s model.Shipment) (model.Status, error) {
	if err := c.throttle(ctx); err != nil {
		return "", err
	}
	next, ok := model.Next(s.Status)
	if !ok || time.Since(s.History[len(s.History)-1].OccurredAt) < c.step {
		return s.Status, nil
	}
	return next, nil
}

// throttle은 택배사의 초당 호출 한도를 여러 인스턴스가 함께 지키게 한다.
func (c *Simulator) throttle(ctx context.Context) error {
	for {
		key := fmt.Sprintf("carrier:%d", time.Now().Unix())
		n, err := c.redis.Incr(ctx, key).Result()
		if err != nil {
			return err
		}
		c.redis.Expire(ctx, key, 5*time.Second)
		if n <= callsPerSecond {
			return nil
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(100 * time.Millisecond):
		}
	}
}
