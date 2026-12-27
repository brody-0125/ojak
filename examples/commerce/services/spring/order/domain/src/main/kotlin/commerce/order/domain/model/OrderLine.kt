package commerce.order.domain.model

/**
 * 주문한 상품. 금액은 모두 주문한 수량 전체의 값이다.
 *
 * @property sellerId 입점 셀러. 직매입 상품이면 null이다.
 * @property cancelledQuantity quantity 가운데 취소된 수량
 * @property returnedQuantity quantity 가운데 반품된 수량
 * @property discount 이 상품에 나눠 적용한 쿠폰 할인
 * @property sellerDiscount discount 가운데 셀러가 부담하는 금액. 고객에게 보이지 않는다.
 */
data class OrderLine(
    val orderLineId: Int,
    val skuId: String,
    val productId: String,
    val sellerId: String?,
    val name: String,
    val quantity: Int,
    val unitPrice: Long,
    val cancelledQuantity: Int = 0,
    val returnedQuantity: Int = 0,
    val discount: Long = 0,
    val sellerDiscount: Long = 0,
) {
    fun discounted(discount: Long, sellerDiscount: Long) = copy(discount = discount, sellerDiscount = sellerDiscount)

    internal fun cancel(amount: Int) = copy(cancelledQuantity = minOf(quantity, cancelledQuantity + amount))

    internal fun returned(amount: Int) = copy(returnedQuantity = minOf(quantity - cancelledQuantity, returnedQuantity + amount))

    fun remainingQuantity(): Int = quantity - cancelledQuantity - returnedQuantity

    fun remainingDiscount(): Long = remaining(discount)

    fun remainingSellerDiscount(): Long = remaining(sellerDiscount)

    /** 취소하거나 반품한 수량의 몫을 내림해서 뺀다. 환불도 같은 값을 뺀 금액이므로 남은 금액과 환불의 합이 맞는다. */
    private fun remaining(total: Long): Long = total - total * (quantity - remainingQuantity()) / quantity

    /** 취소하거나 반품한 수량만큼 돌려줄 금액 */
    internal fun refund(): Long = unitPrice * (quantity - remainingQuantity()) - (discount - remainingDiscount())
}
