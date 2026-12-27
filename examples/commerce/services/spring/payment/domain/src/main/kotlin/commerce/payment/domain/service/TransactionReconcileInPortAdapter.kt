package commerce.payment.domain.service

import commerce.payment.domain.model.PgTransaction
import commerce.payment.domain.port.inbound.TransactionReconcileCommandIn
import commerce.payment.domain.port.outbound.MismatchReportPort
import commerce.payment.domain.port.outbound.PaymentStorePort
import commerce.payment.domain.port.outbound.PgCallPort
import commerce.payment.domain.port.outbound.RefundStorePort
import java.time.Duration
import java.time.Instant

class TransactionReconcileInPortAdapter(
    private val payments: PaymentStorePort,
    private val refunds: RefundStorePort,
    private val pg: PgCallPort,
    private val mismatches: MismatchReportPort,
) : TransactionReconcileCommandIn {
    override fun reconcile(from: Instant, grace: Duration) {
        val until = Instant.now().minus(grace)
        for (transaction in pg.transactionsSince(from)) {
            if (!transaction.approvedAt.isAfter(until)) compare(transaction)
        }
    }

    private fun compare(transaction: PgTransaction) {
        val id = transaction.transactionId
        val payment = payments.findByTransaction(id)
        if (payment == null && !refunds.exists(id)) {
            mismatches.report(id, "PG에만 있는 승인 ${transaction.amount}원, 승인 번호 ${transaction.approvalId}")
        } else if (payment != null && payment.amount != transaction.amount) {
            mismatches.report(id, "승인 금액이 다름. PG ${transaction.amount}원, 결제 ${payment.amount}원")
        } else if (refunds.doneAmount(id) > transaction.refundedAmount) {
            mismatches.report(id, "PG에 없는 환불이 있음. PG ${transaction.refundedAmount}원, 결제 ${refunds.doneAmount(id)}원")
        }
    }
}
