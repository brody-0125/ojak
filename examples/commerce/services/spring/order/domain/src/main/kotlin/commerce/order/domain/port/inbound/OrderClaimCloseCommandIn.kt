package commerce.order.domain.port.inbound

/** returned는 상품 줄(orderLineId)마다 반품으로 인정한 수량이다. */
interface OrderClaimCloseCommandIn {
    fun close(eventId: String, orderId: String, claimId: String, returned: Map<Int, Int>, allLinesReturned: Boolean)
}
