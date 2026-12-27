package commerce.payment.domain.service

import commerce.payment.domain.model.PaymentException
import commerce.payment.domain.model.PgUnavailableException
import commerce.payment.domain.model.Refund
import commerce.payment.domain.port.inbound.RefundSendCommandIn
import commerce.payment.domain.port.outbound.PaymentEventPublishPort
import commerce.payment.domain.port.outbound.PaymentStorePort
import commerce.payment.domain.port.outbound.PgCallPort
import commerce.payment.domain.port.outbound.RefundStorePort
import commerce.payment.domain.port.outbound.TransactionRunPort
import java.time.Instant

class RefundSendInPortAdapter(
    private val payments: PaymentStorePort,
    private val refunds: RefundStorePort,
    private val pg: PgCallPort,
    private val events: PaymentEventPublishPort,
    private val tx: TransactionRunPort,
) : RefundSendCommandIn {
    override fun send() {
        for (refund in refunds.findDue(Instant.now())) {
            try {
                // 요청 번호가 같아 다시 보내도 PG에서 두 번 환불되지 않는다.
                pg.refund(refund.requestId, refund.pgTransactionId, refund.amount)
            } catch (e: PgUnavailableException) {
                refunds.update(refund.failed(Instant.now()))
                continue
            }
            complete(refund)
        }
    }

    private fun complete(refund: Refund) {
        tx.run {
            val current = payments.lock(refund.paymentId) ?: throw PaymentException.notFound()
            if (!refunds.markDone(refund.requestId) || refund.late) return@run
            val refunded = current.refunded(refund.amount)
            payments.update(refunded)
            events.refunded(refunded, refund.amount, refund.claimId)
        }
    }
}
