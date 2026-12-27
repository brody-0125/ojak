package commerce.order.domain.port.inbound

interface OrderSweepCommandIn {
    /** 결제 기한이 지난 주문을 취소하고, 배송 완료 후 7일이 지난 주문을 구매 확정한다. */
    fun sweep()
}
