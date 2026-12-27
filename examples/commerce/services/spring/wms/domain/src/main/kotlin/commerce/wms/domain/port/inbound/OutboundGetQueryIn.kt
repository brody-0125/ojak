package commerce.wms.domain.port.inbound

import commerce.wms.domain.model.Outbound

interface OutboundGetQueryIn {
    fun get(outboundOrderId: String): Outbound
}
