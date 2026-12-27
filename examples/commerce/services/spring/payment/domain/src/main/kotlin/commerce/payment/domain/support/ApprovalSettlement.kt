package commerce.payment.domain.support

import commerce.payment.domain.model.Payment
import commerce.payment.domain.model.PaymentException
import commerce.payment.domain.model.PaymentStatus
import commerce.payment.domain.model.Refund
import commerce.payment.domain.port.outbound.PaymentEventPublishPort
import commerce.payment.domain.port.outbound.PaymentStorePort
import commerce.payment.domain.port.outbound.RefundStorePort
import commerce.payment.domain.port.outbound.TransactionRunPort
import java.time.Instant

/** 승인 결과를 결제에 반영한다. 같은 승인 번호의 결과를 여러 번 받아도 한 번만 반영한다. */
class ApprovalSettlement(
    private val payments: PaymentStorePort,
    private val refunds: RefundStorePort,
    private val events: PaymentEventPublishPort,
    private val tx: TransactionRunPort,
) {
    /** @param approved PG가 승인하지 않았으면 null. PG를 거치지 않는 결제는 빈 문자열이다. */
    fun settle(asked: Payment, approved: String?): Payment = tx.run {
        val current = payments.lock(asked.paymentId) ?: throw PaymentException.notFound()
        if (requireNotNull(asked.approvalId) != current.approvalId) return@run current
        val next = when {
            approved == null -> current.notApproved()
            current.status == PaymentStatus.CANCELLED -> {
                // 승인하는 사이에 주문이 취소됐으면 받은 돈을 돌려준다.
                if (approved.isNotEmpty()) refunds.insert(lateRefund(current, approved))
                current.notApproved()
            }
            else -> current.captured(approved.ifEmpty { null }, Instant.now()).also { events.captured(it) }
        }
        payments.update(next)
        next
    }

    private fun lateRefund(payment: Payment, transactionId: String) = Refund(
        "${payment.approvalId}:late", payment.paymentId, null, transactionId, payment.amount, true, 0, Instant.now(),
    )
}
