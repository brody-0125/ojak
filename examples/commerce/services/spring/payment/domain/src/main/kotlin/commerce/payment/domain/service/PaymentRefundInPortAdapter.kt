package commerce.payment.domain.service

import commerce.payment.domain.model.PaymentException
import commerce.payment.domain.port.inbound.PaymentRefundCommandIn
import commerce.payment.domain.port.outbound.EventRecordPort
import commerce.payment.domain.port.outbound.PaymentStorePort
import commerce.payment.domain.port.outbound.TransactionRunPort
import commerce.payment.domain.support.RefundRegistration

class PaymentRefundInPortAdapter(
    private val payments: PaymentStorePort,
    private val registration: RefundRegistration,
    private val processed: EventRecordPort,
    private val tx: TransactionRunPort,
) : PaymentRefundCommandIn {
    override fun refund(eventId: String, orderId: String, claimId: String?, amount: Long) {
        tx.run {
            if (!processed.markFirst(eventId)) return@run
            val payment = payments.lockByOrder(orderId) ?: throw PaymentException.notFound()
            registration.register(payment, amount, claimId, eventId)
        }
    }
}
