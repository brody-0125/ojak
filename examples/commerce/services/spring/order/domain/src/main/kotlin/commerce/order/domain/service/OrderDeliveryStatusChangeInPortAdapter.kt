package commerce.order.domain.service

import commerce.order.domain.port.inbound.OrderDeliveryStatusChangeCommandIn
import commerce.order.domain.support.OrderEventTransition

class OrderDeliveryStatusChangeInPortAdapter(private val orders: OrderEventTransition) : OrderDeliveryStatusChangeCommandIn {
    override fun change(eventId: String, orderId: String, status: String) {
        orders.apply(eventId, orderId) { it.deliveryStatus(status) }
    }
}
