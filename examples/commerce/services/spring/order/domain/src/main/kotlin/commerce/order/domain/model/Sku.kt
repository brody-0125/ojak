package commerce.order.domain.model

/** @property sellerId 직매입 상품이면 null이다. */
data class Sku(val skuId: String, val productId: String, val sellerId: String?, val name: String, val price: Long)
