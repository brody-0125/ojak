package commerce.payment.domain.support

import commerce.payment.domain.model.Payment
import commerce.payment.domain.model.PaymentException
import commerce.payment.domain.model.Refund
import commerce.payment.domain.port.outbound.PaymentEventPublishPort
import commerce.payment.domain.port.outbound.PaymentStorePort
import commerce.payment.domain.port.outbound.RefundStorePort
import java.time.Instant

/** 환불을 저장만 하고 PG에는 RefundSendCommandIn이 보낸다. PG가 멈춰 있어도 환불을 잃지 않는다. 부르는 쪽의 트랜잭션에서 실행한다. */
class RefundRegistration(
    private val payments: PaymentStorePort,
    private val refunds: RefundStorePort,
    private val events: PaymentEventPublishPort,
) {
    fun register(payment: Payment, amount: Long, claimId: String?, requestId: String) {
        if (!payment.isCaptured()) throw PaymentException.conflict("NOT_CAPTURED", "승인되지 않은 결제입니다.")
        payment.refunded(refunds.pendingAmount(payment.paymentId) + amount) // 금액이 결제 금액을 넘으면 예외
        val transactionId = payment.pgTransactionId
        if (transactionId == null || amount == 0L) {
            val refunded = payment.refunded(amount)
            payments.update(refunded)
            events.refunded(refunded, amount, claimId)
        } else {
            refunds.insert(Refund(requestId, payment.paymentId, claimId, transactionId, amount, false, 0, Instant.now()))
        }
    }
}
