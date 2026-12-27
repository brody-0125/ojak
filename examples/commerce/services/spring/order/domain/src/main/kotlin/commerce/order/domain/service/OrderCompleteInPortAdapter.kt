package commerce.order.domain.service

import commerce.order.domain.model.Order
import commerce.order.domain.model.OrderException
import commerce.order.domain.port.inbound.OrderCompleteCommandIn
import commerce.order.domain.support.OrderTransition

class OrderCompleteInPortAdapter(private val orders: OrderTransition) : OrderCompleteCommandIn {
    override fun complete(orderId: String, memberId: String): Order = orders.apply(orderId) {
        if (it.memberId != memberId) throw OrderException.notFound()
        it.completed()
    }
}
