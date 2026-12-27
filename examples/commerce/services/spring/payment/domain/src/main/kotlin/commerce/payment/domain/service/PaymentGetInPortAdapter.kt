package commerce.payment.domain.service

import commerce.payment.domain.model.Payment
import commerce.payment.domain.model.PaymentException
import commerce.payment.domain.port.inbound.PaymentGetQueryIn
import commerce.payment.domain.port.outbound.PaymentStorePort

class PaymentGetInPortAdapter(
    private val payments: PaymentStorePort,
) : PaymentGetQueryIn {
    override fun get(paymentId: String): Payment = payments.find(paymentId) ?: throw PaymentException.notFound()
}
