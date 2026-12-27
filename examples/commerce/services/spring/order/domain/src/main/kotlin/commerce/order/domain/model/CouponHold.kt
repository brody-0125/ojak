package commerce.order.domain.model

data class CouponDiscount(val total: Long, val seller: Long)

/** @property discounts 예약한 쿠폰으로 상품(skuId)마다 받는 할인 */
data class CouponHold(val holdId: String, val discounts: Map<String, CouponDiscount>)
