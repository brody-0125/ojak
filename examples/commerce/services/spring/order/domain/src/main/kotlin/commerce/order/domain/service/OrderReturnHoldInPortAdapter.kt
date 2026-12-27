package commerce.order.domain.service

import commerce.order.domain.port.inbound.OrderReturnHoldCommandIn
import commerce.order.domain.support.OrderTransition
import java.time.Instant

class OrderReturnHoldInPortAdapter(private val orders: OrderTransition) : OrderReturnHoldCommandIn {
    override fun hold(orderId: String, claimId: String) {
        orders.apply(orderId) { it.returnHeld(claimId, Instant.now()) }
    }
}
