package commerce.order.api.adapter

import commerce.order.domain.port.inbound.OrderSweepCommandIn
import org.springframework.scheduling.annotation.Scheduled
import org.springframework.stereotype.Component

@Component
class OrderSweeper(private val orders: OrderSweepCommandIn) {
    @Scheduled(fixedDelay = 5000)
    fun sweep() = orders.sweep()
}
