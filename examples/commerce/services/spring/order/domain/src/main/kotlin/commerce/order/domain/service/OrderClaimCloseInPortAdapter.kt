package commerce.order.domain.service

import commerce.order.domain.port.inbound.OrderClaimCloseCommandIn
import commerce.order.domain.support.OrderEventTransition

class OrderClaimCloseInPortAdapter(private val orders: OrderEventTransition) : OrderClaimCloseCommandIn {
    override fun close(eventId: String, orderId: String, claimId: String, returned: Map<Int, Int>, allLinesReturned: Boolean) {
        orders.apply(eventId, orderId) { it.claimClosed(claimId, returned, allLinesReturned) }
    }
}
