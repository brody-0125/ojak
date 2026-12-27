package commerce.order.domain.model

import java.time.Duration
import java.time.Instant
import java.util.EnumSet

/**
 * 주문. 상태는 앞으로만 움직인다.
 * 이벤트가 토픽마다 다른 순서로 도착할 수 있어, 이미 지난 단계의 이벤트는 오류 없이 무시한다.
 */
data class Order(
    val orderId: String,
    val memberId: String,
    val status: OrderStatus,
    val lines: List<OrderLine>,
    val amounts: Amounts,
    val holds: Holds,
    val address: ShippingAddress?,
    val paymentId: String,
    val createdAt: Instant,
    val expiresAt: Instant,
    val deliveredAt: Instant? = null,
    val trackingNumber: String? = null,
    val deliveryStatus: String? = null,
    val openClaim: Boolean = false,
    val refunded: Refunded = Refunded.NONE, // 부분 취소가 없던 때 저장한 주문에는 이 값이 없다.
    /** 접수하고 있는 반품. 신청 ID마다 이 기록이 풀리는 시각을 둔다. */
    val returnHolds: Map<String, Instant> = emptyMap(),
    /** 승인 이벤트를 받고 아직 끝나지 않은 반품 */
    val openClaims: Set<String> = emptySet(),
    /** 끝난 반품. 승인 이벤트는 토픽이 달라 완료 이벤트보다 늦게 올 수 있다. */
    val closedClaims: Set<String> = emptySet(),
) {
    fun paid(): Order = if (status == OrderStatus.PENDING_PAYMENT) copy(status = OrderStatus.PAID) else this

    fun preparing(): Order = if (status == OrderStatus.PAID) copy(status = OrderStatus.PREPARING) else this

    fun shipped(tracking: String): Order {
        if (status != OrderStatus.PAID && status != OrderStatus.PREPARING) return this
        return copy(status = OrderStatus.SHIPPED, trackingNumber = tracking)
    }

    fun deliveryStatus(value: String): Order {
        if (value == deliveryStatus || deliveryStatus == "DELIVERED") return this
        return copy(deliveryStatus = value)
    }

    fun delivered(tracking: String, at: Instant): Order {
        if (status != OrderStatus.PAID && status != OrderStatus.PREPARING && status != OrderStatus.SHIPPED) return this
        return copy(status = OrderStatus.DELIVERED, deliveredAt = at, trackingNumber = tracking, deliveryStatus = "DELIVERED")
    }

    /** 반품이 진행 중이거나 접수하고 있다. */
    fun onReturn(now: Instant): Boolean = openClaim || returnHolds.values.any { now.isBefore(it) }

    /** 반품을 승인하기 전에 기록한다. 구매 확정과 같은 주문을 잠그고 바꾸므로 둘 중 하나만 성공한다. */
    fun returnHeld(claimId: String, now: Instant): Order {
        if (status != OrderStatus.DELIVERED) {
            throw OrderException.conflict("NOT_RETURNABLE", "배송이 끝나고 구매 확정하지 않은 주문만 반품할 수 있습니다.")
        }
        return copy(returnHolds = returnHolds + (claimId to now.plus(RETURN_HOLD)))
    }

    fun returnReleased(claimId: String): Order = copy(returnHolds = returnHolds - claimId)

    fun completed(now: Instant = Instant.now()): Order {
        if (status == OrderStatus.COMPLETED) return this
        if (status != OrderStatus.DELIVERED) throw OrderException.conflict("NOT_DELIVERED", "배송이 끝난 주문만 구매 확정할 수 있습니다.")
        if (onReturn(now)) throw OrderException.conflict("CLAIM_IN_PROGRESS", "반품이 진행 중입니다.")
        return copy(status = OrderStatus.COMPLETED)
    }

    fun claimOpened(claimId: String): Order {
        if (claimId in closedClaims) return this
        return copy(openClaim = true, openClaims = openClaims + claimId, returnHolds = returnHolds - claimId)
    }

    /**
     * 그 신청의 기록만 지운다. 늦게 온 이벤트가 다음 반품의 기록을 지우면 안 된다.
     *
     * @param returned 상품 줄마다 반품으로 인정한 수량. 반품을 거절했으면 모두 0이다.
     */
    fun claimClosed(claimId: String, returned: Map<Int, Int>, allReturned: Boolean): Order = copy(
        status = if (allReturned && status == OrderStatus.DELIVERED) OrderStatus.RETURNED else status,
        lines = lines.map { it.returned(returned[it.orderLineId] ?: 0) },
        openClaim = (openClaims - claimId).isNotEmpty(),
        openClaims = openClaims - claimId,
        closedClaims = closedClaims + claimId,
        returnHolds = returnHolds - claimId,
    )

    fun cancelledByCustomer(): Order {
        if (status == OrderStatus.CANCELLED) return this
        if (status != OrderStatus.PENDING_PAYMENT && status != OrderStatus.PAID) {
            throw OrderException.conflict("PICKING_STARTED", "출고 준비가 시작되어 취소할 수 없습니다.")
        }
        return cancelled()
    }

    fun cancelledByShortage(): Order = if (status in BEFORE_SHIPPING) cancelled() else this

    /** 결품을 뺀 나머지는 계속 출고한다. 토픽이 달라 출고나 배송 완료 이벤트보다 늦게 올 수 있으므로 그 뒤의 상태도 받는다. */
    fun partlyCancelled(missing: Map<String, Int>): Order {
        if (status in NOT_PARTLY_CANCELLABLE) return this
        val next = lines.map { it.cancel(missing[it.skuId] ?: 0) }
        return copy(lines = next, refunded = refund(next))
    }

    /** 할인은 상품마다 취소하거나 반품한 수량의 비율만큼 뺀다. 배송비는 돌려주지 않는다. 카드로 받은 돈부터 돌려주고 모자라면 적립금으로 돌려준다. */
    private fun refund(lines: List<OrderLine>): Refunded {
        val value = lines.sumOf { it.refund() }
        val payment = minOf(value, amounts.paid)
        return Refunded(payment, value - payment)
    }

    /** 취소와 반품으로 돌려준 금액을 뺀, 고객이 결제한 금액 */
    fun netPaid(): Long = amounts.paid - refund(lines).payment

    /** 취소한 수량의 합. 늘어나면 취소를 알린다. */
    fun cancelledQuantity(): Int = lines.sumOf { it.cancelledQuantity }

    private fun cancelled(): Order {
        val payment = if (status == OrderStatus.PENDING_PAYMENT) 0 else amounts.paid
        return copy(
            status = OrderStatus.CANCELLED,
            lines = lines.map { it.cancel(it.quantity) },
            refunded = Refunded(payment, amounts.pointUsed),
        )
    }

    fun expired(now: Instant): Order = if (status == OrderStatus.PENDING_PAYMENT && now.isAfter(expiresAt)) cancelled() else this

    companion object {
        val PAYMENT_WINDOW: Duration = Duration.ofMinutes(15)
        val AUTO_COMPLETE_AFTER: Duration = Duration.ofDays(7)

        /** claim이 기록을 풀지 못한 채 멈췄을 때 구매 확정을 다시 받기까지의 시간. 승인 이벤트는 보통 몇 초 안에 온다. */
        val RETURN_HOLD: Duration = Duration.ofMinutes(10)
        private val BEFORE_SHIPPING = EnumSet.of(OrderStatus.PENDING_PAYMENT, OrderStatus.PAID, OrderStatus.PREPARING)
        private val NOT_PARTLY_CANCELLABLE = EnumSet.of(OrderStatus.PENDING_PAYMENT, OrderStatus.CANCELLED, OrderStatus.RETURNED)
    }
}
