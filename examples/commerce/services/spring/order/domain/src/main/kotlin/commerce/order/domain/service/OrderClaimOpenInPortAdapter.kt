package commerce.order.domain.service

import commerce.order.domain.port.inbound.OrderClaimOpenCommandIn
import commerce.order.domain.support.OrderEventTransition

class OrderClaimOpenInPortAdapter(private val orders: OrderEventTransition) : OrderClaimOpenCommandIn {
    override fun open(eventId: String, orderId: String, claimId: String) {
        orders.apply(eventId, orderId) { it.claimOpened(claimId) }
    }
}
