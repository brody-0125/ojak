package commerce.order.domain.port.inbound

import commerce.order.domain.model.Order

interface OrderGetQueryIn {
    fun get(orderId: String): Order
}
