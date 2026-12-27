package commerce.order.api.controller

import commerce.order.domain.model.Amounts
import commerce.order.domain.model.Order
import commerce.order.domain.model.OrderLine
import commerce.order.domain.model.OrderStatus
import commerce.order.domain.model.PaymentMethod
import commerce.order.domain.model.Refunded
import jakarta.validation.Valid
import jakarta.validation.constraints.Min
import jakarta.validation.constraints.NotBlank
import jakarta.validation.constraints.NotEmpty
import jakarta.validation.constraints.NotNull
import jakarta.validation.constraints.Size
import java.time.Instant

data class ItemRequest(@field:NotBlank val skuId: String, @field:Min(1) val quantity: Int)

data class CreateRequest(
    @field:NotEmpty @field:Valid val items: List<ItemRequest>,
    @field:NotBlank val addressId: String,
    val couponId: String?,
    @field:Size(max = 10) val couponIds: List<@NotBlank String>?,
    @field:NotNull @field:Min(0) val pointAmount: Long?,
    @field:NotNull val paymentMethod: PaymentMethod?,
) {
    /** 이전 필드 couponId도 받는다. */
    fun coupons(): List<String> = (listOfNotNull(couponId) + couponIds.orEmpty()).distinct()
}

enum class CancelBy { CUSTOMER }

data class CancelRequest(@field:NotNull val reason: CancelBy?)

/** 셀러가 부담하는 할인은 고객 화면까지 전달되므로 넣지 않는다. */
data class LineResponse(
    val orderLineId: Int,
    val skuId: String,
    val sellerId: String?,
    val name: String,
    val quantity: Int,
    val unitPrice: Long,
    val cancelledQuantity: Int,
    val returnedQuantity: Int,
    val discount: Long,
) {
    companion object {
        fun of(line: OrderLine) = LineResponse(
            line.orderLineId, line.skuId, line.sellerId, line.name, line.quantity, line.unitPrice,
            line.cancelledQuantity, line.returnedQuantity, line.discount,
        )
    }
}

data class OrderResponse(
    val orderId: String,
    val memberId: String,
    val status: OrderStatus,
    val lines: List<LineResponse>,
    val amounts: Amounts,
    val paymentId: String,
    val expiresAt: Instant,
    val createdAt: Instant,
    val trackingNumber: String?,
    val deliveryStatus: String?,
    val refunded: Refunded,
) {
    companion object {
        fun of(order: Order) = OrderResponse(
            order.orderId, order.memberId, order.status, order.lines.map(LineResponse::of), order.amounts, order.paymentId,
            order.expiresAt, order.createdAt, order.trackingNumber, order.deliveryStatus, order.refunded,
        )
    }
}

data class OrderListResponse(val items: List<OrderResponse>)

data class AddressResponse(val recipient: String, val phone: String, val postalCode: String, val line1: String, val line2: String?)
