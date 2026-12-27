package commerce.order.infrastructure.messaging

import commerce.order.domain.model.CancelReason
import commerce.order.domain.model.Order
import commerce.order.domain.model.OrderStatus
import commerce.order.domain.port.outbound.OrderEventPublishPort
import commerce.order.events.generated.OrderCancelled
import commerce.order.events.generated.OrderCancelledHolds
import commerce.order.events.generated.OrderCancelledV2
import commerce.order.events.generated.OrderCancelledV2LinesInner
import commerce.order.events.generated.OrderCancelledV2Refund
import commerce.order.events.generated.OrderCompleted
import commerce.order.events.generated.OrderCompletedLinesInner
import commerce.order.events.generated.OrderConfirmed
import commerce.order.events.generated.OrderConfirmedAmounts
import commerce.order.events.generated.OrderConfirmedLinesInner
import commerce.order.events.generated.Topics
import commerce.support.Outbox
import java.time.OffsetDateTime
import java.time.ZoneOffset
import org.springframework.stereotype.Component
import tools.jackson.databind.json.JsonMapper

/** 주문을 생성된 메시지 타입으로 바꾼다. 배송지는 넣지 않는다. */
@Component
class OrderEventPublishOutPortAdapter(private val outbox: Outbox, private val json: JsonMapper) : OrderEventPublishPort {
    override fun confirmed(order: Order) {
        val amounts = order.amounts
        val event = OrderConfirmed(
            orderId = order.orderId,
            memberId = order.memberId,
            confirmedAt = now(),
            lines = order.lines.map {
                OrderConfirmedLinesInner(orderLineId = it.orderLineId, skuId = it.skuId, quantity = it.quantity, unitPrice = it.unitPrice)
            },
            amounts = OrderConfirmedAmounts(
                items = amounts.items,
                discount = amounts.discount,
                pointUsed = amounts.pointUsed,
                shippingFee = amounts.shippingFee,
                paid = amounts.paid,
            ),
            holds = holds(order),
        )
        append(Topics.ORDER_CONFIRMED, order, event)
    }

    /** 구독 서비스가 모두 v2로 옮길 때까지 v1도 함께 보낸다. v1은 부분 취소를 표현할 수 없어 전체 취소만 보낸다. */
    override fun cancelled(before: Order, after: Order, reason: CancelReason) {
        val all = after.status == OrderStatus.CANCELLED
        val lines = after.lines.zip(before.lines).mapNotNull { (line, old) ->
            val quantity = line.cancelledQuantity - old.cancelledQuantity
            if (quantity > 0) OrderCancelledV2LinesInner(orderLineId = line.orderLineId, skuId = line.skuId, quantity = quantity) else null
        }
        val event = OrderCancelledV2(
            orderId = after.orderId,
            memberId = after.memberId,
            reason = OrderCancelledV2.Reason.valueOf(reason.name),
            cancelledAt = now(),
            fullyCancelled = all,
            lines = lines,
            refund = OrderCancelledV2Refund(
                payment = after.refunded.payment - before.refunded.payment,
                point = after.refunded.point - before.refunded.point,
            ),
            holds = holds(after),
        )
        append(Topics.ORDER_CANCELLED_V2, after, event)
        if (all) {
            val old = OrderCancelled(
                orderId = after.orderId,
                memberId = after.memberId,
                reason = OrderCancelled.Reason.valueOf(reason.name),
                cancelledAt = now(),
                holds = holds(after),
            )
            append(Topics.ORDER_CANCELLED, after, old)
        }
    }

    override fun completed(order: Order) {
        // 셀러 정산의 근거다. 취소하거나 반품한 수량을 뺀다.
        val lines = order.lines.filter { it.remainingQuantity() > 0 }.map {
            OrderCompletedLinesInner(
                orderLineId = it.orderLineId,
                skuId = it.skuId,
                productId = it.productId,
                sellerId = it.sellerId,
                quantity = it.remainingQuantity(),
                unitPrice = it.unitPrice,
                discount = it.remainingDiscount(),
                sellerDiscount = it.remainingSellerDiscount(),
            )
        }
        val event = OrderCompleted(
            orderId = order.orderId,
            memberId = order.memberId,
            paid = order.netPaid(),
            lines = lines,
            completedAt = now(),
        )
        append(Topics.ORDER_COMPLETED, order, event)
    }

    private fun holds(order: Order) = OrderCancelledHolds(
        reservationId = order.holds.reservationId,
        couponHoldId = order.holds.couponHoldId,
        pointHoldId = order.holds.pointHoldId,
    )

    private fun now(): OffsetDateTime = OffsetDateTime.now(ZoneOffset.UTC)

    private fun append(topic: String, order: Order, event: Any) {
        outbox.append(topic, order.orderId, json.writeValueAsBytes(event))
    }
}
