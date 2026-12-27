package commerce.order.domain.port.inbound

import commerce.order.domain.model.Order

interface OrderCompleteCommandIn {
    fun complete(orderId: String, memberId: String): Order
}
