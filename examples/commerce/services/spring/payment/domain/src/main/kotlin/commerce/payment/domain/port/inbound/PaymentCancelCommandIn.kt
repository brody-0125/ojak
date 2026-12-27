package commerce.payment.domain.port.inbound

interface PaymentCancelCommandIn {
    /** 미결제면 이후 승인을 막고, 이미 승인됐으면 전액 환불한다. */
    fun cancel(eventId: String, orderId: String)
}
