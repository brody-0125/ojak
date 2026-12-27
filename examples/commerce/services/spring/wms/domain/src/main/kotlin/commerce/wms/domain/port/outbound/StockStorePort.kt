package commerce.wms.domain.port.outbound

import commerce.wms.domain.model.Line

interface StockStorePort {
    fun findAt(location: String): List<Line>

    fun lock(location: String, skuId: String): Int

    fun add(location: String, skuId: String, delta: Int)
}
