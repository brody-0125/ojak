package commerce.payment.domain.port.inbound

import commerce.payment.domain.model.Payment

interface PaymentGetQueryIn {
    fun get(paymentId: String): Payment
}
