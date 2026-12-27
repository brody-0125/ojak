package commerce.claim.domain.port.outbound

/** 반품을 승인하는 동안 주문이 구매 확정되지 않게 한다. */
interface OrderReturnHoldPort {
    /** 구매 확정했거나 반품할 수 없는 주문이면 거절한다. */
    fun hold(orderId: String, claimId: String)

    fun release(orderId: String, claimId: String)
}
