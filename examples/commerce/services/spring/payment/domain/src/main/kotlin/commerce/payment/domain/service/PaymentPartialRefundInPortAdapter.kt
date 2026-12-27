package commerce.payment.domain.service

import commerce.payment.domain.model.PaymentException
import commerce.payment.domain.port.inbound.PaymentPartialRefundCommandIn
import commerce.payment.domain.port.outbound.EventRecordPort
import commerce.payment.domain.port.outbound.PaymentStorePort
import commerce.payment.domain.port.outbound.TransactionRunPort
import commerce.payment.domain.support.RefundRegistration

class PaymentPartialRefundInPortAdapter(
    private val payments: PaymentStorePort,
    private val registration: RefundRegistration,
    private val processed: EventRecordPort,
    private val tx: TransactionRunPort,
) : PaymentPartialRefundCommandIn {
    override fun refundPartly(eventId: String, orderId: String, amount: Long) {
        if (amount <= 0) return // 적립금으로만 돌려주는 취소는 결제와 상관없다.
        tx.run {
            if (!processed.markFirst(eventId)) return@run
            val payment = payments.lockByOrder(orderId) ?: throw PaymentException.notFound()
            registration.register(payment, amount, null, eventId)
        }
    }
}
