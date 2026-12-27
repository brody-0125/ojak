package commerce.wms.domain.service

import commerce.wms.domain.model.SkuInfo
import commerce.wms.domain.port.inbound.SkuSaveCommandIn
import commerce.wms.domain.port.outbound.EventRecordPort
import commerce.wms.domain.port.outbound.SkuStorePort
import commerce.wms.domain.port.outbound.TransactionRunPort

class SkuSaveInPortAdapter(
    private val skus: SkuStorePort,
    private val processed: EventRecordPort,
    private val tx: TransactionRunPort,
) : SkuSaveCommandIn {

    override fun save(eventId: String, skus: List<SkuInfo>) {
        tx.run {
            if (processed.markFirst(eventId)) skus.forEach { this.skus.save(it.skuId, it.barcode, it.name) }
        }
    }
}
