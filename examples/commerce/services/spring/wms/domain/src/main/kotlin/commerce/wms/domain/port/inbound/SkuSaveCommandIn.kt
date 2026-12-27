package commerce.wms.domain.port.inbound

import commerce.wms.domain.model.SkuInfo

/** eventId로 중복 처리를 막는다. */
interface SkuSaveCommandIn {
    fun save(eventId: String, skus: List<SkuInfo>)
}
