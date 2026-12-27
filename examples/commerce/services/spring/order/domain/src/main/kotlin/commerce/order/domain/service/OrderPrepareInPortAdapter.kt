package commerce.order.domain.service

import commerce.order.domain.port.inbound.OrderPrepareCommandIn
import commerce.order.domain.support.OrderEventTransition

class OrderPrepareInPortAdapter(private val orders: OrderEventTransition) : OrderPrepareCommandIn {
    override fun prepare(eventId: String, orderId: String) {
        orders.apply(eventId, orderId) { it.preparing() }
    }
}
