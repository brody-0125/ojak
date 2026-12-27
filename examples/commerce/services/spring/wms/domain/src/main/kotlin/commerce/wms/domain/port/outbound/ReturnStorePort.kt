package commerce.wms.domain.port.outbound

import commerce.wms.domain.model.ReturnReceipt

interface ReturnStorePort {
    fun save(receipt: ReturnReceipt)

    fun find(returnId: String): ReturnReceipt?
}
