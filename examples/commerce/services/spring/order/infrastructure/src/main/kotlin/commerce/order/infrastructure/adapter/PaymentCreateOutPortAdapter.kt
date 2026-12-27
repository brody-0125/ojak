package commerce.order.infrastructure.adapter

import commerce.order.domain.model.PaymentMethod
import commerce.order.domain.port.outbound.PaymentCreatePort
import commerce.order.infrastructure.client.payment.generated.apis.PaymentApi
import commerce.order.infrastructure.client.payment.generated.models.CreatePaymentRequest
import java.time.Instant
import java.time.ZoneOffset
import org.springframework.stereotype.Component

@Component
class PaymentCreateOutPortAdapter(private val api: PaymentApi) : PaymentCreatePort {
    override fun create(orderId: String, memberId: String, amount: Long, method: PaymentMethod, expiresAt: Instant): String {
        val request = CreatePaymentRequest(
            orderId = orderId,
            memberId = memberId,
            amount = amount,
            method = CreatePaymentRequest.Method.valueOf(method.name),
            expiresAt = expiresAt.atOffset(ZoneOffset.UTC),
        )
        return remote("payment") { api.createPayment(orderId, request) }.paymentId
    }
}
