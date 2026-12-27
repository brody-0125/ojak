package commerce.claim.domain.port.outbound

interface OrderCancelPort {
    /** 이미 취소한 주문이면 그 결과를 돌려준다. 반환값은 카드로 돌려줄 금액이다. */
    fun cancel(orderId: String): Long
}
