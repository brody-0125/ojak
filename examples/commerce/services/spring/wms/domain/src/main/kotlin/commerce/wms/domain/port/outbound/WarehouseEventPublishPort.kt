package commerce.wms.domain.port.outbound

import commerce.wms.domain.model.AdjustReason
import commerce.wms.domain.model.Line
import commerce.wms.domain.model.Outbound
import commerce.wms.domain.model.ReturnReceipt

interface WarehouseEventPublishPort {
    fun stockAdjusted(skuId: String, delta: Int, reason: AdjustReason)

    fun pickingStarted(outbound: Outbound)

    fun packed(outbound: Outbound)

    /** continues는 나머지 상품을 계속 출고하는지다. */
    fun shortage(outbound: Outbound, missing: List<Line>, continues: Boolean)

    fun shipped(outbound: Outbound)

    fun returnInspected(receipt: ReturnReceipt)
}
