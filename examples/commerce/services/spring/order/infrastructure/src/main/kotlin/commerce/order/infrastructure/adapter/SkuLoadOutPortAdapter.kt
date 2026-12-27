package commerce.order.infrastructure.adapter

import commerce.order.domain.model.Sku
import commerce.order.domain.port.outbound.SkuLoadPort
import commerce.order.infrastructure.client.catalog.generated.apis.CatalogApi
import commerce.order.infrastructure.client.catalog.generated.models.SkuBatchRequest
import org.springframework.stereotype.Component

@Component
class SkuLoadOutPortAdapter(private val api: CatalogApi) : SkuLoadPort {
    override fun load(skuIds: List<String>): Map<String, Sku> =
        remote("catalog") { api.batchGetSkus(SkuBatchRequest(skuIds = skuIds)) }
            .items
            .map { Sku(it.skuId, it.productId, it.sellerId, it.name, it.price) }
            .associateBy { it.skuId }
}
