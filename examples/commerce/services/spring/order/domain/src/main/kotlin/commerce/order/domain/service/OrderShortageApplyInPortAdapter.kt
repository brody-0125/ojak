package commerce.order.domain.service

import commerce.order.domain.model.CancelReason
import commerce.order.domain.port.inbound.OrderShortageApplyCommandIn
import commerce.order.domain.support.OrderEventTransition

class OrderShortageApplyInPortAdapter(private val orders: OrderEventTransition) : OrderShortageApplyCommandIn {
    override fun apply(eventId: String, orderId: String, missing: Map<String, Int>, continues: Boolean) {
        orders.apply(eventId, orderId, CancelReason.SHORTAGE) { if (continues) it.partlyCancelled(missing) else it.cancelledByShortage() }
    }
}
