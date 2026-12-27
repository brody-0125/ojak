package commerce.order.domain.service

import commerce.order.domain.port.inbound.OrderDeliverCommandIn
import commerce.order.domain.support.OrderEventTransition
import java.time.Instant

class OrderDeliverInPortAdapter(private val orders: OrderEventTransition) : OrderDeliverCommandIn {
    override fun deliver(eventId: String, orderId: String, trackingNumber: String, at: Instant) {
        orders.apply(eventId, orderId) { it.delivered(trackingNumber, at) }
    }
}
