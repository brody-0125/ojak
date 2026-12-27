package commerce.order.domain.port.inbound

interface OrderReturnReleaseCommandIn {
    fun release(orderId: String, claimId: String)
}
