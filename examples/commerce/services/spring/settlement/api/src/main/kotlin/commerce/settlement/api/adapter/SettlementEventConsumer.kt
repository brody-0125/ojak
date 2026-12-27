package commerce.settlement.api.adapter

import commerce.settlement.domain.model.Sale
import commerce.settlement.domain.port.inbound.SaleRecordCommandIn
import commerce.settlement.events.generated.OrderCompleted
import commerce.settlement.events.generated.Topics
import org.springframework.kafka.annotation.KafkaListener
import org.springframework.messaging.handler.annotation.Header
import org.springframework.messaging.handler.annotation.Payload
import org.springframework.stereotype.Component

/** 메시지 타입은 여기서 끝내고 domain에는 값만 넘긴다. */
@Component
class SettlementEventConsumer(private val sales: SaleRecordCommandIn) {
    /** sellerId가 없으면 직매입 상품이므로 정산하지 않는다. */
    @KafkaListener(topics = [Topics.ORDER_COMPLETED])
    fun orderCompleted(@Header("ce_id") id: ByteArray, @Payload event: OrderCompleted) {
        val completedAt = event.completedAt.toInstant()
        val sold = requireNotNull(event.lines).mapNotNull {
            val sellerId = it.sellerId ?: return@mapNotNull null
            Sale(
                orderId = event.orderId,
                orderLineId = it.orderLineId,
                sellerId = sellerId,
                skuId = it.skuId,
                quantity = it.quantity,
                amount = it.unitPrice * it.quantity,
                platformDiscount = it.discount - it.sellerDiscount,
                sellerDiscount = it.sellerDiscount,
                completedAt = completedAt,
            )
        }
        sales.record(String(id), sold)
    }
}
