package commerce.payment.domain.port.inbound

import commerce.payment.domain.model.Payment

interface PaymentConfirmCommandIn {
    fun confirm(paymentId: String, memberId: String, pgToken: String): Payment
}
