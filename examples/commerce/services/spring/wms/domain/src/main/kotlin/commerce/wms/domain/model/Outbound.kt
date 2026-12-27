package commerce.wms.domain.model

import java.time.Instant

/** 출고 하나는 상자 하나로 보낸다. */
data class Outbound(
    val outboundOrderId: String,
    val orderId: String,
    val status: OutboundStatus,
    val lines: List<Line>,
    val parcel: Parcel?,
    val shippedAt: Instant?,
) {
    data class Parcel(val packageId: String, val trackingNumber: String, val labelZpl: String)

    /** 허용하지 않는 상태 변경이면 409로 끝난다. */
    fun to(next: OutboundStatus): Outbound {
        val allowed = when (next) {
            OutboundStatus.PICKING, OutboundStatus.CANCELLED -> status == OutboundStatus.RECEIVED
            OutboundStatus.PACKING, OutboundStatus.SHORTAGE -> status == OutboundStatus.PICKING
            else -> false
        }
        if (!allowed) throw invalid()
        return copy(status = next)
    }

    /** 결품을 뺀 나머지만 출고한다. 남은 상품이 없으면 출고를 끝낸다. */
    fun without(skuId: String, missing: Int): Outbound {
        if (status != OutboundStatus.PICKING) throw invalid()
        val left = lines
            .map { if (it.skuId == skuId) Line(skuId, it.quantity - missing) else it }
            .filter { it.quantity > 0 }
        return if (left.isEmpty()) to(OutboundStatus.SHORTAGE) else copy(lines = left)
    }

    fun packed(value: Parcel): Outbound {
        if (status != OutboundStatus.PACKING) throw invalid()
        return copy(status = OutboundStatus.PACKED, parcel = value, shippedAt = null)
    }

    fun shipped(at: Instant): Outbound {
        if (status != OutboundStatus.PACKED) throw invalid()
        return copy(status = OutboundStatus.SHIPPED, shippedAt = at)
    }

    private fun invalid() = WmsException.conflict("INVALID_OUTBOUND_STATUS", "출고 상태가 ${status}라서 처리할 수 없습니다.")

    companion object {
        fun received(id: String, orderId: String, lines: List<Line>): Outbound =
            Outbound(id, orderId, OutboundStatus.RECEIVED, lines, null, null)
    }
}
