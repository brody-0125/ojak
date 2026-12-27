package commerce.wms.domain.support

import commerce.wms.domain.model.Line
import commerce.wms.domain.model.Sku
import commerce.wms.domain.model.TaskLine
import commerce.wms.domain.model.WmsException
import commerce.wms.domain.port.outbound.SkuStorePort

/** 상품 줄을 작업 줄로 바꾼다. */
class TaskLineBuilder(private val skus: SkuStorePort) {
    fun build(lines: List<Line>, location: (Sku) -> String): List<TaskLine> = lines.mapIndexed { index, line ->
        val sku = skus.find(line.skuId)
            ?: throw WmsException.rule("UNKNOWN_SKU", "등록되지 않은 상품입니다: ${line.skuId}")
        TaskLine.of(index + 1, location(sku), sku, line.quantity)
    }
}
