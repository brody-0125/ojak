package commerce.order.domain.support

import commerce.order.domain.model.CancelReason
import commerce.order.domain.model.Order
import commerce.order.domain.port.outbound.EventRecordPort
import commerce.order.domain.port.outbound.TransactionRunPort

/** 다른 서비스의 이벤트는 처음 받았을 때만 반영한다. 중복 확인과 주문 변경은 한 트랜잭션이다. */
class OrderEventTransition(
    private val orders: OrderTransition,
    private val processed: EventRecordPort,
    private val tx: TransactionRunPort,
) {
    fun apply(eventId: String, orderId: String, reason: CancelReason? = null, transition: (Order) -> Order) {
        tx.run { if (processed.markFirst(eventId)) orders.apply(orderId, reason, transition) }
    }
}
