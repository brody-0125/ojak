package commerce.claim.infrastructure.adapter

import commerce.claim.domain.port.outbound.OrderReturnHoldPort
import commerce.claim.infrastructure.client.order.generated.apis.OrderApi
import org.springframework.stereotype.Component

@Component
class OrderReturnHoldOutPortAdapter(private val api: OrderApi) : OrderReturnHoldPort {
    override fun hold(orderId: String, claimId: String) {
        remote("order") { api.holdReturn(orderId, claimId) }
    }

    override fun release(orderId: String, claimId: String) {
        remote("order") { api.releaseReturn(orderId, claimId) }
    }
}
