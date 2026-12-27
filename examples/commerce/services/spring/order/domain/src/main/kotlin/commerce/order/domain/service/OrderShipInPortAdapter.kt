package commerce.order.domain.service

import commerce.order.domain.port.inbound.OrderShipCommandIn
import commerce.order.domain.support.OrderEventTransition

class OrderShipInPortAdapter(private val orders: OrderEventTransition) : OrderShipCommandIn {
    override fun ship(eventId: String, orderId: String, trackingNumber: String) {
        orders.apply(eventId, orderId) { it.shipped(trackingNumber) }
    }
}
