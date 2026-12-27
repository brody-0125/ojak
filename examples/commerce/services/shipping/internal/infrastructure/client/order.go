package client

import (
	"context"

	"commerce/shipping/internal/domain/model"
	"commerce/shipping/internal/domain/port/outbound"
	"commerce/shipping/internal/generated/order"
	gateway "gitlab.example.com/commerce/platform/platform/runtime/go"
)

// OrderAdapter는 생성된 타입을 여기서 끝내고 domain에는 값만 넘긴다.
type OrderAdapter struct{ api *order.APIClient }

var _ outbound.LoadCustomerAddress = OrderAdapter{}

func NewOrderAdapter(c Clients) OrderAdapter { return OrderAdapter{c.Order} }

func (a OrderAdapter) CustomerAddress(ctx context.Context, orderID string) (model.Address, error) {
	found, err := gateway.Call("order", a.api.OrderAPI.GetShippingAddress(ctx, orderID).Execute)
	if err != nil {
		return model.Address{}, err
	}
	return model.Address{Recipient: found.GetRecipient(), Phone: found.GetPhone(), PostalCode: found.GetPostalCode(), Line1: found.GetLine1(), Line2: found.GetLine2()}, nil
}
