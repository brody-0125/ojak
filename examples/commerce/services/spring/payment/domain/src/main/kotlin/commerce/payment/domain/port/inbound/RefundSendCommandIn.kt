package commerce.payment.domain.port.inbound

interface RefundSendCommandIn {
    /** 저장해 둔 환불을 PG에 보낸다. */
    fun send()
}
