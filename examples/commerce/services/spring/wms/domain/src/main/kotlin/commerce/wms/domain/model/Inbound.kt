package commerce.wms.domain.model

import java.time.Instant

data class Inbound(val inboundOrderId: String, val status: InboundStatus, val lines: List<Line>, val expectedAt: Instant) {
    fun to(next: InboundStatus): Inbound = copy(status = next)
}
