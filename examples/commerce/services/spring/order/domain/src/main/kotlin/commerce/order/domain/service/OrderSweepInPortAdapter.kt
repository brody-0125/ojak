package commerce.order.domain.service

import commerce.order.domain.model.CancelReason
import commerce.order.domain.model.Order
import commerce.order.domain.model.OrderStatus
import commerce.order.domain.port.inbound.OrderSweepCommandIn
import commerce.order.domain.port.outbound.OrderStorePort
import commerce.order.domain.support.OrderTransition
import java.time.Instant

class OrderSweepInPortAdapter(private val orders: OrderStorePort, private val transition: OrderTransition) : OrderSweepCommandIn {
    override fun sweep() {
        val now = Instant.now()
        for (id in orders.findUnpaidExpired(now)) transition.apply(id, CancelReason.PAYMENT_EXPIRED) { it.expired(now) }
        for (id in orders.findDeliveredBefore(now.minus(Order.AUTO_COMPLETE_AFTER))) {
            transition.apply(id) { if (it.status == OrderStatus.DELIVERED && !it.onReturn(now)) it.completed(now) else it }
        }
    }
}
