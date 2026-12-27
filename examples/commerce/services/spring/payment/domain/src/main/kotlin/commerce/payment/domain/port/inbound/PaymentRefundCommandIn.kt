package commerce.payment.domain.port.inbound

interface PaymentRefundCommandIn {
    fun refund(eventId: String, orderId: String, claimId: String?, amount: Long)
}
