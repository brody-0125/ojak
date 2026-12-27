package commerce.order.api.controller

import commerce.order.domain.model.CreateOrderCommand
import commerce.order.domain.port.inbound.OrderCancelCommandIn
import commerce.order.domain.port.inbound.OrderCompleteCommandIn
import commerce.order.domain.port.inbound.OrderCreateCommandIn
import commerce.order.domain.port.inbound.OrderGetQueryIn
import commerce.order.domain.port.inbound.OrderListQueryIn
import commerce.order.domain.port.inbound.OrderReturnHoldCommandIn
import commerce.order.domain.port.inbound.OrderReturnReleaseCommandIn
import commerce.support.AllowCallers
import jakarta.validation.Valid
import org.springframework.http.HttpStatus
import org.springframework.web.bind.annotation.DeleteMapping
import org.springframework.web.bind.annotation.GetMapping
import org.springframework.web.bind.annotation.PathVariable
import org.springframework.web.bind.annotation.PostMapping
import org.springframework.web.bind.annotation.PutMapping
import org.springframework.web.bind.annotation.RequestBody
import org.springframework.web.bind.annotation.RequestHeader
import org.springframework.web.bind.annotation.RequestMapping
import org.springframework.web.bind.annotation.ResponseStatus
import org.springframework.web.bind.annotation.RestController

@RestController
@RequestMapping("/api/v1/orders")
class OrderController(
    private val orderCreate: OrderCreateCommandIn,
    private val orderGet: OrderGetQueryIn,
    private val orderList: OrderListQueryIn,
    private val orderComplete: OrderCompleteCommandIn,
    private val orderCancel: OrderCancelCommandIn,
    private val orderReturnHold: OrderReturnHoldCommandIn,
    private val orderReturnRelease: OrderReturnReleaseCommandIn,
) {
    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    fun create(
        @RequestHeader("X-Member-Id") memberId: String,
        @RequestHeader("Idempotency-Key") key: String,
        @Valid @RequestBody request: CreateRequest,
    ): OrderResponse {
        val items = request.items.map { CreateOrderCommand.Item(it.skuId, it.quantity) }
        val command = CreateOrderCommand(
            key, memberId, items, request.addressId, request.coupons(), request.pointAmount!!, request.paymentMethod!!,
        )
        return OrderResponse.of(orderCreate.create(command))
    }

    @GetMapping
    fun list(@RequestHeader("X-Member-Id") memberId: String): OrderListResponse =
        OrderListResponse(orderList.listByMember(memberId).map(OrderResponse::of))

    @GetMapping("/{orderId}")
    fun get(@PathVariable orderId: String): OrderResponse = OrderResponse.of(orderGet.get(orderId))

    @PostMapping("/{orderId}/complete")
    fun complete(
        @PathVariable orderId: String,
        @RequestHeader("X-Member-Id") memberId: String,
        @RequestHeader("Idempotency-Key") key: String,
    ): OrderResponse = OrderResponse.of(orderComplete.complete(orderId, memberId))

    @PostMapping("/{orderId}/cancel")
    @AllowCallers("claim")
    fun cancel(
        @PathVariable orderId: String,
        @RequestHeader("Idempotency-Key") key: String,
        @Valid @RequestBody request: CancelRequest,
    ): OrderResponse = OrderResponse.of(orderCancel.cancel(orderId))

    @PutMapping("/{orderId}/return-holds/{claimId}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    @AllowCallers("claim")
    fun holdReturn(@PathVariable orderId: String, @PathVariable claimId: String) = orderReturnHold.hold(orderId, claimId)

    @DeleteMapping("/{orderId}/return-holds/{claimId}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    @AllowCallers("claim")
    fun releaseReturn(@PathVariable orderId: String, @PathVariable claimId: String) =
        orderReturnRelease.release(orderId, claimId)

    @GetMapping("/{orderId}/shipping-address")
    @AllowCallers("wms", "shipping")
    fun shippingAddress(@PathVariable orderId: String): AddressResponse {
        val address = requireNotNull(orderGet.get(orderId).address)
        return AddressResponse(address.recipient, address.phone, address.postalCode, address.line1, address.line2)
    }
}
