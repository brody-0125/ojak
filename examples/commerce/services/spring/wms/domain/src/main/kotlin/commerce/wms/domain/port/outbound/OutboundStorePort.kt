package commerce.wms.domain.port.outbound

import commerce.wms.domain.model.Outbound

interface OutboundStorePort {
    fun find(outboundOrderId: String): Outbound?

    fun lock(outboundOrderId: String): Outbound?

    fun findByOrder(orderId: String): Outbound?

    fun lockByPackage(packageId: String): Outbound?

    fun insert(outbound: Outbound)

    fun update(outbound: Outbound)

    /** 출고 생성과 취소가 동시에 와도 하나씩 처리하도록 주문별로 잠근다. */
    fun lockOrder(orderId: String)

    fun markCancelled(orderId: String)

    fun isCancelled(orderId: String): Boolean
}
