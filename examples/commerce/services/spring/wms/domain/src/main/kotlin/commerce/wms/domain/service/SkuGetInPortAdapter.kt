package commerce.wms.domain.service

import commerce.wms.domain.model.Sku
import commerce.wms.domain.model.WmsException
import commerce.wms.domain.port.inbound.SkuGetQueryIn
import commerce.wms.domain.port.outbound.SkuStorePort

class SkuGetInPortAdapter(
    private val skus: SkuStorePort,
) : SkuGetQueryIn {

    override fun getByBarcode(barcode: String): Sku = skus.findByBarcode(barcode) ?: throw WmsException.notFound("상품")
}
