package commerce.wms.domain.port.inbound

import commerce.wms.domain.model.Inbound
import commerce.wms.domain.model.Line
import java.time.Instant

interface InboundCreateCommandIn {
    fun create(requestId: String, lines: List<Line>, expectedAt: Instant): Inbound
}
