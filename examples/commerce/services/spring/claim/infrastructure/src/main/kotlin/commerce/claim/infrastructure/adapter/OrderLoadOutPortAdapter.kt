package commerce.claim.infrastructure.adapter

import commerce.claim.domain.model.OrderSnapshot
import commerce.claim.domain.port.outbound.OrderLoadPort
import commerce.claim.infrastructure.client.order.generated.apis.OrderApi
import org.springframework.stereotype.Component
import org.springframework.web.client.HttpClientErrorException

@Component
class OrderLoadOutPortAdapter(private val api: OrderApi) : OrderLoadPort {
    override fun find(orderId: String): OrderSnapshot? = remote("order") {
        try {
            val order = api.getOrder(orderId)
            val lines = order.lines.map {
                OrderSnapshot.Line(
                    it.orderLineId, it.skuId, it.quantity, it.cancelledQuantity ?: 0, it.unitPrice, it.discount,
                )
            }
            OrderSnapshot(orderId, order.memberId, order.status.value, lines, order.amounts.paid)
        } catch (e: HttpClientErrorException.NotFound) {
            null
        }
    }
}
