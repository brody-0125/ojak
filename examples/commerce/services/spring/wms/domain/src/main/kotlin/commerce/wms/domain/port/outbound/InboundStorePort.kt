package commerce.wms.domain.port.outbound

import commerce.wms.domain.model.Inbound

interface InboundStorePort {
    /** 같은 ID가 이미 있으면 false */
    fun insert(inbound: Inbound): Boolean

    fun find(inboundOrderId: String): Inbound?

    fun update(inbound: Inbound)
}
