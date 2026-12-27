package commerce.order.domain.model

/**
 * @property lineDiscounts 상품(skuId)마다 나눠 적용한 할인
 * @property allApplied 적용할 상품이 없거나 최소 금액에 못 미친 쿠폰이 있으면 false
 */
data class Quote(val items: Long, val discount: Long, val shippingFee: Long, val lineDiscounts: Map<String, Long>, val allApplied: Boolean)
