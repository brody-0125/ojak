package commerce.order.domain.port.inbound

interface OrderReturnHoldCommandIn {
    fun hold(orderId: String, claimId: String)
}
