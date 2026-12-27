package commerce.order.domain.service

import commerce.order.domain.model.Order
import commerce.order.domain.model.OrderException
import commerce.order.domain.port.inbound.OrderGetQueryIn
import commerce.order.domain.port.outbound.OrderStorePort

class OrderGetInPortAdapter(private val orders: OrderStorePort) : OrderGetQueryIn {
    override fun get(orderId: String): Order = orders.find(orderId) ?: throw OrderException.notFound()
}
