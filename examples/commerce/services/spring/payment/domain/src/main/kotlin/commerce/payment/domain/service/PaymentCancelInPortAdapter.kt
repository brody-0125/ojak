package commerce.payment.domain.service

import commerce.payment.domain.model.PaymentStatus
import commerce.payment.domain.port.inbound.PaymentCancelCommandIn
import commerce.payment.domain.port.outbound.EventRecordPort
import commerce.payment.domain.port.outbound.PaymentStorePort
import commerce.payment.domain.port.outbound.RefundStorePort
import commerce.payment.domain.port.outbound.TransactionRunPort
import commerce.payment.domain.support.RefundRegistration

class PaymentCancelInPortAdapter(
    private val payments: PaymentStorePort,
    private val refunds: RefundStorePort,
    private val registration: RefundRegistration,
    private val processed: EventRecordPort,
    private val tx: TransactionRunPort,
) : PaymentCancelCommandIn {
    override fun cancel(eventId: String, orderId: String) {
        tx.run {
            if (!processed.markFirst(eventId)) return@run
            val payment = payments.lockByOrder(orderId) ?: return@run
            if (payment.status == PaymentStatus.READY || payment.status == PaymentStatus.CONFIRMING) {
                payments.update(payment.cancelled())
            } else if (payment.isCaptured()) {
                val rest = payment.refundable() - refunds.pendingAmount(payment.paymentId)
                registration.register(payment, rest, null, eventId)
            }
        }
    }
}
