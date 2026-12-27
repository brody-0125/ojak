package commerce.claim.domain.port.outbound

interface OutboundCancelPort {
    /** 피킹을 시작했으면 ClaimException(CONFLICT). 여러 번 불러도 된다. */
    fun cancel(orderId: String)
}
