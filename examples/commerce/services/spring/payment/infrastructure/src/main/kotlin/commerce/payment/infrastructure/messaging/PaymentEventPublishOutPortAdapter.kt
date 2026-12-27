package commerce.payment.infrastructure.messaging

import commerce.payment.domain.model.Payment
import commerce.payment.domain.port.outbound.PaymentEventPublishPort
import commerce.payment.events.generated.PaymentCaptured
import commerce.payment.events.generated.PaymentRefunded
import commerce.payment.events.generated.Topics
import commerce.support.Outbox
import java.time.OffsetDateTime
import java.time.ZoneOffset
import org.springframework.stereotype.Component
import tools.jackson.databind.json.JsonMapper

/** 결제를 생성된 메시지 타입으로 바꾼다. */
@Component
class PaymentEventPublishOutPortAdapter(private val outbox: Outbox, private val json: JsonMapper) : PaymentEventPublishPort {
    override fun captured(payment: Payment) {
        val event = PaymentCaptured(
            paymentId = payment.paymentId,
            orderId = payment.orderId,
            amount = payment.amount,
            capturedAt = requireNotNull(payment.capturedAt).atOffset(ZoneOffset.UTC),
        )
        append(Topics.PAYMENT_CAPTURED, payment, event)
    }

    override fun refunded(payment: Payment, amount: Long, claimId: String?) {
        val event = PaymentRefunded(
            paymentId = payment.paymentId,
            orderId = payment.orderId,
            claimId = claimId,
            amount = amount,
            refundedAt = OffsetDateTime.now(ZoneOffset.UTC),
        )
        append(Topics.PAYMENT_REFUNDED, payment, event)
    }

    private fun append(topic: String, payment: Payment, event: Any) {
        outbox.append(topic, payment.orderId, json.writeValueAsBytes(event))
    }
}
