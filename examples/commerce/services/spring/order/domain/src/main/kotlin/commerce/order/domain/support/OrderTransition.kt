package commerce.order.domain.support

import commerce.order.domain.model.CancelReason
import commerce.order.domain.model.Order
import commerce.order.domain.model.OrderException
import commerce.order.domain.model.OrderStatus
import commerce.order.domain.port.outbound.OrderEventPublishPort
import commerce.order.domain.port.outbound.OrderStorePort
import commerce.order.domain.port.outbound.TransactionRunPort

/** 주문을 잠그고 바꾼 뒤, 새로 들어간 상태에 맞는 이벤트를 같은 트랜잭션에 남긴다. */
class OrderTransition(
    private val orders: OrderStorePort,
    private val events: OrderEventPublishPort,
    private val tx: TransactionRunPort,
) {
    fun apply(orderId: String, reason: CancelReason? = null, transition: (Order) -> Order): Order = tx.run {
        val before = orders.lock(orderId) ?: throw OrderException.notFound()
        val after = transition(before)
        if (after == before) {
            before
        } else {
            orders.update(after)
            if (after.cancelledQuantity() != before.cancelledQuantity()) events.cancelled(before, after, requireNotNull(reason))
            if (after.status != before.status) publishStatus(after)
            after
        }
    }

    private fun publishStatus(order: Order) {
        when (order.status) {
            OrderStatus.PAID -> events.confirmed(order)
            OrderStatus.COMPLETED -> events.completed(order)
            else -> Unit
        }
    }
}
