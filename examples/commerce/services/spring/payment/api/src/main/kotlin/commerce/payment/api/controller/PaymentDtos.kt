package commerce.payment.api.controller

import commerce.payment.domain.model.Payment
import commerce.payment.domain.model.PaymentMethod
import commerce.payment.domain.model.PaymentStatus
import io.swagger.v3.oas.annotations.media.Schema
import jakarta.validation.constraints.Min
import jakarta.validation.constraints.NotBlank
import jakarta.validation.constraints.NotNull
import java.time.Instant

@Schema(
    name = "CreatePaymentRequest",
    example = "{\"orderId\":\"ord_01JFXQ8Z3N\",\"memberId\":\"mem_01JABC4T7K\",\"amount\":28000,\"method\":\"CARD\",\"expiresAt\":\"2026-12-24T10:15:30Z\"}",
)
data class CreateRequest(
    @field:NotBlank val orderId: String,
    @field:NotBlank val memberId: String,
    @field:NotNull @field:Min(0) val amount: Long?,
    @field:NotNull val method: PaymentMethod?,
    @field:NotNull val expiresAt: Instant?,
)

@Schema(name = "ConfirmPaymentRequest", example = "{\"pgToken\":\"pg_ok_1\"}")
data class ConfirmRequest(@field:NotBlank val pgToken: String)

@Schema(
    name = "Payment",
    requiredProperties = ["paymentId", "orderId", "amount", "refundedAmount", "method", "status"],
    example = "{\"paymentId\":\"pay_01JFXQ9A1B\",\"orderId\":\"ord_01JFXQ8Z3N\",\"amount\":28000,\"refundedAmount\":1,\"method\":\"CARD\",\"status\":\"READY\",\"capturedAt\":\"2026-12-24T10:15:30Z\"}",
)
data class PaymentResponse(
    val paymentId: String,
    val orderId: String,
    val amount: Long,
    val refundedAmount: Long,
    val method: PaymentMethod,
    @field:Schema(description = "CONFIRMING은 PG에 승인을 요청했지만 결과를 아직 확인하지 못한 상태다")
    val status: PaymentStatus,
    val capturedAt: Instant?,
) {
    companion object {
        fun of(payment: Payment) = PaymentResponse(
            payment.paymentId, payment.orderId, payment.amount, payment.refundedAmount, payment.method, payment.status,
            payment.capturedAt,
        )
    }
}
