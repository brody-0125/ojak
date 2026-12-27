package commerce.wms.domain.service

import commerce.wms.domain.model.Outbound
import commerce.wms.domain.model.WmsException
import commerce.wms.domain.port.inbound.OutboundGetQueryIn
import commerce.wms.domain.port.outbound.OutboundStorePort

class OutboundGetInPortAdapter(
    private val outbounds: OutboundStorePort,
) : OutboundGetQueryIn {

    override fun get(outboundOrderId: String): Outbound =
        outbounds.find(outboundOrderId) ?: throw WmsException.notFound("출고")
}
