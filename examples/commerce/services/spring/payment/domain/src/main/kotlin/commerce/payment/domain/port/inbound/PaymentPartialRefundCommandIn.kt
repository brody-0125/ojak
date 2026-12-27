package commerce.payment.domain.port.inbound

interface PaymentPartialRefundCommandIn {
    /** 부분 취소된 금액만 환불한다. */
    fun refundPartly(eventId: String, orderId: String, amount: Long)
}
