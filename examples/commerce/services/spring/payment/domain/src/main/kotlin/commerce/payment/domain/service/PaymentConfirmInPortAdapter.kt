package commerce.payment.domain.service

import commerce.payment.domain.model.Payment
import commerce.payment.domain.model.PaymentException
import commerce.payment.domain.model.PaymentMethod
import commerce.payment.domain.model.PaymentStatus
import commerce.payment.domain.model.PgUnavailableException
import commerce.payment.domain.port.inbound.PaymentConfirmCommandIn
import commerce.payment.domain.port.outbound.PaymentStorePort
import commerce.payment.domain.port.outbound.PgCallPort
import commerce.payment.domain.port.outbound.TransactionRunPort
import commerce.payment.domain.support.ApprovalSettlement
import java.time.Instant
import java.util.UUID

class PaymentConfirmInPortAdapter(
    private val payments: PaymentStorePort,
    private val pg: PgCallPort,
    private val approvals: ApprovalSettlement,
    private val tx: TransactionRunPort,
) : PaymentConfirmCommandIn {
    override fun confirm(paymentId: String, memberId: String, pgToken: String): Payment {
        val payment = requestApproval(paymentId, memberId)
        if (payment.isCaptured()) return payment
        // PG 호출이 느려도 DB 잠금을 오래 잡지 않도록 트랜잭션 밖에서 승인한다.
        val transactionId = try {
            if (payment.method == PaymentMethod.POINT_ONLY) {
                ""
            } else {
                pg.approve(requireNotNull(payment.approvalId), payment.amount, pgToken)
            }
        } catch (e: PgUnavailableException) {
            // 확인 중으로 둔다. ApprovalResolveCommandIn이 결과를 확인한다.
            return payments.find(paymentId) ?: throw PaymentException.notFound()
        } catch (declined: PaymentException) {
            approvals.settle(payment, null)
            throw declined
        }
        val result = approvals.settle(payment, transactionId)
        if (result.status == PaymentStatus.CANCELLED) throw PaymentException.conflict("ORDER_CANCELLED", "취소된 주문입니다.")
        return result
    }

    /** 승인을 요청하기 전에 저장한다. 응답을 받지 못하거나 서버가 멈춰도 나중에 PG에 결과를 물어볼 수 있다. */
    private fun requestApproval(paymentId: String, memberId: String): Payment = tx.run {
        val current = payments.lock(paymentId) ?: throw PaymentException.notFound()
        if (current.memberId != memberId) throw PaymentException.notFound()
        if (current.isCaptured()) return@run current
        val approvalId = "apr_" + UUID.randomUUID().toString().replace("-", "")
        current.confirming(approvalId, Instant.now()).also { payments.update(it) }
    }
}
