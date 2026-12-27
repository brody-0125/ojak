package commerce.wms.domain.model

/** homeLocation은 상품을 보관하는 위치다. 상품마다 한 곳으로 단순화했다. */
data class Sku(val skuId: String, val barcode: String, val name: String, val homeLocation: String)
