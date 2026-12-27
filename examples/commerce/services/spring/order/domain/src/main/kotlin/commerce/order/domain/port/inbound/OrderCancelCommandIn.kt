package commerce.order.domain.port.inbound

import commerce.order.domain.model.Order

interface OrderCancelCommandIn {
    fun cancel(orderId: String): Order
}
