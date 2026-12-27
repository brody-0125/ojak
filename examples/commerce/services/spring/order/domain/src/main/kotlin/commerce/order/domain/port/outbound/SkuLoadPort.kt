package commerce.order.domain.port.outbound

import commerce.order.domain.model.Sku

interface SkuLoadPort {
    fun load(skuIds: List<String>): Map<String, Sku>
}
