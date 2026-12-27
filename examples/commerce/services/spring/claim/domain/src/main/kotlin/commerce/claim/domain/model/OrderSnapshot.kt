package commerce.claim.domain.model

/** 신청할 때의 주문. 배송이 끝난 주문의 상품과 금액은 바뀌지 않으므로 저장해 두고 환불을 계산할 때 쓴다. */
data class OrderSnapshot(val orderId: String, val memberId: String, val status: String, val lines: List<Line>, val paid: Long) {
    /** discount는 quantity 전체에 나눠 적용한 쿠폰 할인이다. */
    data class Line(
        val orderLineId: Int,
        val skuId: String,
        val quantity: Int,
        val cancelledQuantity: Int,
        val unitPrice: Long,
        val discount: Long,
    ) {
        internal fun delivered(): Int = quantity - cancelledQuantity
    }

    /** 결품으로 취소된 수량에 반품한 수량을 더해 지금까지 돌려줘야 하는 금액. 배송비는 돌려주지 않는다. order의 부분 취소와 같은 규칙이다. */
    internal fun refundUpTo(returned: Map<Int, Int>): Refund {
        val value = lines.sumOf {
            val gone = it.cancelledQuantity + (returned[it.orderLineId] ?: 0)
            it.unitPrice * gone - it.discount * gone / it.quantity
        }
        val payment = minOf(value, paid)
        return Refund(payment, value - payment)
    }
}
