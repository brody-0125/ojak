package commerce.claim.infrastructure.adapter

import commerce.claim.domain.port.outbound.OrderCancelPort
import commerce.claim.infrastructure.client.order.generated.apis.OrderApi
import commerce.claim.infrastructure.client.order.generated.models.CancelRequest
import org.springframework.stereotype.Component

@Component
class OrderCancelOutPortAdapter(private val api: OrderApi) : OrderCancelPort {
    override fun cancel(orderId: String): Long {
        val request = CancelRequest(reason = CancelRequest.Reason.CUSTOMER)
        val result = remote("order") { api.cancelOrder(orderId, "claim-cancel-$orderId", request) }
        return result.refunded?.payment ?: 0
    }
}
