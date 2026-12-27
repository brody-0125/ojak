package commerce.wms.domain.port.inbound

import commerce.wms.domain.model.Line
import commerce.wms.domain.model.Outbound

interface OutboundPackCommandIn {
    fun pack(worker: String, outboundOrderId: String, lines: List<Line>): Outbound.Parcel
}
