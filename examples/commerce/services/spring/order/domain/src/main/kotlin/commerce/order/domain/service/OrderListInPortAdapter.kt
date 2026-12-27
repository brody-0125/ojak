package commerce.order.domain.service

import commerce.order.domain.model.Order
import commerce.order.domain.port.inbound.OrderListQueryIn
import commerce.order.domain.port.outbound.OrderStorePort

class OrderListInPortAdapter(private val orders: OrderStorePort) : OrderListQueryIn {
    override fun listByMember(memberId: String): List<Order> = orders.findByMember(memberId)
}
