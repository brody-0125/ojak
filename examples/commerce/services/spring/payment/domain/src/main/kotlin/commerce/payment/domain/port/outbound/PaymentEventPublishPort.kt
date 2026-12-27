package commerce.payment.domain.port.outbound

import commerce.payment.domain.model.Payment

interface PaymentEventPublishPort {
    fun captured(payment: Payment)

    fun refunded(payment: Payment, amount: Long, claimId: String?)
}
