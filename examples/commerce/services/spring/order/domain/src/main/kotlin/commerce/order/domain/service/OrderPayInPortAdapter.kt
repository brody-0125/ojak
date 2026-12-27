package commerce.order.domain.service

import commerce.order.domain.port.inbound.OrderPayCommandIn
import commerce.order.domain.support.OrderEventTransition

class OrderPayInPortAdapter(private val orders: OrderEventTransition) : OrderPayCommandIn {
    override fun pay(eventId: String, orderId: String) {
        orders.apply(eventId, orderId) { it.paid() }
    }
}
