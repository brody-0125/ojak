package commerce.payment.api.adapter

import com.fasterxml.jackson.databind.ObjectMapper
import commerce.gateway.EventJson
import commerce.payment.domain.port.inbound.PaymentCancelCommandIn
import commerce.payment.domain.port.inbound.PaymentPartialRefundCommandIn
import commerce.payment.domain.port.inbound.PaymentRefundCommandIn
import commerce.payment.events.generated.ClaimRefundRequested
import commerce.payment.events.generated.OrderCancelledV2
import commerce.payment.events.generated.Topics
import org.springframework.kafka.annotation.KafkaListener
import org.springframework.messaging.handler.annotation.Header
import org.springframework.messaging.handler.annotation.Payload
import org.springframework.stereotype.Component

@Component
class PaymentEventConsumer(
    private val cancellation: PaymentCancelCommandIn,
    private val partialRefund: PaymentPartialRefundCommandIn,
    private val refund: PaymentRefundCommandIn,
    private val json: ObjectMapper,
) {
    @KafkaListener(topics = [Topics.ORDER_CANCELLED_V2])
    fun orderCancelled(@Header("ce_id") id: ByteArray, @Payload body: ByteArray) {
        val event = EventJson.read(json, body, OrderCancelledV2::class.java)
        if (event.fullyCancelled) {
            cancellation.cancel(String(id), event.orderId)
        } else {
            partialRefund.refundPartly(String(id), event.orderId, event.refund.payment)
        }
    }

    @KafkaListener(topics = [Topics.CLAIM_REFUND_REQUESTED])
    fun refundRequested(@Header("ce_id") id: ByteArray, @Payload body: ByteArray) {
        val event = EventJson.read(json, body, ClaimRefundRequested::class.java)
        refund.refund(String(id), event.orderId, event.claimId, event.refundAmount)
    }
}
