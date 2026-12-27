package commerce.wms.api.controller

import commerce.support.AllowCallers
import commerce.wms.domain.port.inbound.InboundCreateCommandIn
import commerce.wms.domain.port.inbound.OutboundCancelCommandIn
import commerce.wms.domain.port.inbound.OutboundGetQueryIn
import jakarta.validation.Valid
import org.springframework.http.HttpStatus
import org.springframework.web.bind.annotation.GetMapping
import org.springframework.web.bind.annotation.PathVariable
import org.springframework.web.bind.annotation.PostMapping
import org.springframework.web.bind.annotation.PutMapping
import org.springframework.web.bind.annotation.RequestBody
import org.springframework.web.bind.annotation.RequestHeader
import org.springframework.web.bind.annotation.RequestMapping
import org.springframework.web.bind.annotation.ResponseStatus
import org.springframework.web.bind.annotation.RestController

/** 단말이 아닌 호출자가 쓰는 API */
@RestController
@RequestMapping("/api/v1")
class ServiceController(
    private val inboundCreate: InboundCreateCommandIn,
    private val outboundGet: OutboundGetQueryIn,
    private val outboundCancel: OutboundCancelCommandIn,
) {
    @PostMapping("/inbound-orders")
    @ResponseStatus(HttpStatus.CREATED)
    @AllowCallers("backoffice")
    fun createInbound(
        @RequestHeader("Idempotency-Key") key: String,
        @Valid @RequestBody request: InboundRequest,
    ): InboundResponse {
        val inbound = inboundCreate.create(key, request.lines!!.map { it.toLine() }, request.expectedAt!!)
        return InboundResponse(inbound.inboundOrderId, inbound.status)
    }

    @GetMapping("/outbound-orders/{outboundOrderId}")
    @AllowCallers("backoffice")
    fun outbound(@PathVariable outboundOrderId: String): OutboundResponse {
        val outbound = outboundGet.get(outboundOrderId)
        return OutboundResponse(outbound.outboundOrderId, outbound.orderId, outbound.status, outbound.lines)
    }

    @PutMapping("/outbound-orders/by-order/{orderId}/cancellation")
    @AllowCallers("claim")
    fun cancel(@PathVariable orderId: String): CancellationResponse {
        outboundCancel.cancelByOrder(orderId)
        return CancellationResponse(orderId, "CANCELLED")
    }
}
