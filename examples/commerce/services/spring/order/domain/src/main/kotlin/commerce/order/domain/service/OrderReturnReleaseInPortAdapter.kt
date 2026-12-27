package commerce.order.domain.service

import commerce.order.domain.port.inbound.OrderReturnReleaseCommandIn
import commerce.order.domain.support.OrderTransition

class OrderReturnReleaseInPortAdapter(private val orders: OrderTransition) : OrderReturnReleaseCommandIn {
    override fun release(orderId: String, claimId: String) {
        orders.apply(orderId) { it.returnReleased(claimId) }
    }
}
