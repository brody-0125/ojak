package commerce.order.domain.port.inbound

import commerce.order.domain.model.Order

interface OrderListQueryIn {
    fun listByMember(memberId: String): List<Order>
}
