// Package client는 이 프로젝트가 소유한다. 다시 생성해도 바뀌지 않는다.
package client

import (
	"commerce/shipping/internal/generated/order"
	gateway "gitlab.example.com/commerce/platform/platform/runtime/go"
)

// Clients는 이 서비스가 호출하는 API다.
type Clients struct {
	Order *order.APIClient
}

// New는 주소와 인증을 정한다. 시간 제한과 재시도는 생성된 CallPolicies를 따른다. 주소는 <서비스>_URL 환경 변수가 우선한다.
func New() Clients {
	orderURL := gateway.URL("order", "http://localhost:8082/api/v1")
	return Clients{
		Order: order.NewAPIClient(&order.Configuration{HTTPClient: gateway.HTTPClient(orderURL, order.CallPolicies), Servers: order.ServerConfigurations{{URL: orderURL}}}),
	}
}
