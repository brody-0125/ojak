package commerce.order.domain.model

data class CreateOrderCommand(
    val idempotencyKey: String,
    val memberId: String,
    val items: List<Item>,
    val addressId: String,
    val couponIds: List<String>,
    val pointAmount: Long,
    val method: PaymentMethod,
) {
    data class Item(val skuId: String, val quantity: Int)

    /** 같은 키로 온 두 요청이 같은 주문인지 비교할 때 쓴다. 상품과 쿠폰의 순서는 상관없다. 저장한 값과 비교하므로 형식을 바꾸지 않는다. */
    fun content(): String =
        "${items.map { "${it.skuId}x${it.quantity}" }.sorted()}|$addressId|${couponIds.sorted()}|$pointAmount|$method"
}
