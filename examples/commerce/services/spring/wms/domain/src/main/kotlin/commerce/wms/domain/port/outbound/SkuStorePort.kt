package commerce.wms.domain.port.outbound

import commerce.wms.domain.model.Sku

interface SkuStorePort {
    fun find(skuId: String): Sku?

    fun findByBarcode(barcode: String): Sku?

    /** 처음 보는 상품이면 보관 위치를 정해 준다. */
    fun save(skuId: String, barcode: String, name: String)

    fun locationExists(location: String): Boolean
}
