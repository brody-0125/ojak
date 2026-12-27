package commerce.wms.domain.port.inbound

import commerce.wms.domain.model.Sku

interface SkuGetQueryIn {
    fun getByBarcode(barcode: String): Sku
}
