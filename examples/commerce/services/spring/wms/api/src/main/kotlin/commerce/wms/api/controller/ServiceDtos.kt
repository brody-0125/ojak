package commerce.wms.api.controller

import commerce.wms.domain.model.InboundStatus
import commerce.wms.domain.model.Line
import commerce.wms.domain.model.OutboundStatus
import jakarta.validation.Valid
import jakarta.validation.constraints.NotEmpty
import jakarta.validation.constraints.NotNull
import java.time.Instant

data class InboundRequest(@field:NotEmpty val lines: List<@Valid LineRequest>?, @field:NotNull val expectedAt: Instant?)

data class InboundResponse(val inboundOrderId: String, val status: InboundStatus)

data class OutboundResponse(val outboundOrderId: String, val orderId: String, val status: OutboundStatus, val lines: List<Line>)

data class CancellationResponse(val orderId: String, val status: String)
