package commerce.order.domain.service

import commerce.order.domain.model.CancelReason
import commerce.order.domain.model.Order
import commerce.order.domain.port.inbound.OrderCancelCommandIn
import commerce.order.domain.support.OrderTransition

class OrderCancelInPortAdapter(private val orders: OrderTransition) : OrderCancelCommandIn {
    override fun cancel(orderId: String): Order = orders.apply(orderId, CancelReason.CUSTOMER) { it.cancelledByCustomer() }
}
