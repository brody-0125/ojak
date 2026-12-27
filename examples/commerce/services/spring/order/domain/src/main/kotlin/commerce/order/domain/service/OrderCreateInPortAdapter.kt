package commerce.order.domain.service

import commerce.order.domain.model.Amounts
import commerce.order.domain.model.CouponHold
import commerce.order.domain.model.CreateOrderCommand
import commerce.order.domain.model.Holds
import commerce.order.domain.model.Order
import commerce.order.domain.model.OrderException
import commerce.order.domain.model.OrderLine
import commerce.order.domain.model.OrderStatus
import commerce.order.domain.model.PaymentMethod
import commerce.order.domain.model.Quote
import commerce.order.domain.port.inbound.OrderCreateCommandIn
import commerce.order.domain.port.outbound.AddressLoadPort
import commerce.order.domain.port.outbound.BenefitHoldPort
import commerce.order.domain.port.outbound.OrderStorePort
import commerce.order.domain.port.outbound.PaymentCreatePort
import commerce.order.domain.port.outbound.QuoteCalculatePort
import commerce.order.domain.port.outbound.SkuLoadPort
import commerce.order.domain.port.outbound.StockReservePort
import commerce.order.domain.port.outbound.TransactionRunPort
import java.time.Instant
import java.util.UUID

class OrderCreateInPortAdapter(
    private val orders: OrderStorePort,
    private val skus: SkuLoadPort,
    private val quotes: QuoteCalculatePort,
    private val addresses: AddressLoadPort,
    private val stock: StockReservePort,
    private val benefits: BenefitHoldPort,
    private val payments: PaymentCreatePort,
    private val tx: TransactionRunPort,
) : OrderCreateCommandIn {
    override fun create(command: CreateOrderCommand): Order {
        // 주문 번호를 요청에서 만들면, 중간에 끊긴 요청을 다시 보내도 재고 예약이 겹치지 않는다.
        val seed = "${command.memberId}:${command.idempotencyKey}".toByteArray()
        val orderId = "ord_" + UUID.nameUUIDFromBytes(seed).toString().replace("-", "")
        orders.find(orderId)?.let { return sameRequest(it, command) }
        val priced = priceLines(command.items)
        val quote = quotes.quote(priced, command.couponIds)
        if (!quote.allApplied) throw OrderException.rule("COUPON_NOT_APPLICABLE", "이 주문에 쓸 수 없는 쿠폰이 있습니다.")
        val amounts = Amounts.of(quote.items, quote.discount, command.pointAmount, quote.shippingFee)
        if ((command.method == PaymentMethod.POINT_ONLY) != (amounts.paid == 0L)) {
            throw OrderException.rule("PAYMENT_METHOD_MISMATCH", "결제할 금액과 결제 수단이 맞지 않습니다.")
        }
        val address = addresses.load(command.memberId, command.addressId)
        // 원격 예약은 트랜잭션으로 되돌릴 수 없어 역순으로 취소한다. 취소까지 실패하면 예약이 20분 뒤 스스로 풀린다.
        val undo = ArrayDeque<() -> Unit>()
        try {
            val reservationId = stock.reserve(orderId, priced)
            undo.addFirst { stock.release(reservationId) }
            val coupon = if (command.couponIds.isEmpty()) null else benefits.holdCoupons(orderId, command.memberId, command.couponIds, priced)
            if (coupon != null) undo.addFirst { benefits.releaseCoupons(coupon.holdId) }
            val lines = discounted(priced, quote, coupon)
            val pointHold = if (command.pointAmount == 0L) null else benefits.holdPoints(orderId, command.memberId, command.pointAmount)
            if (pointHold != null) undo.addFirst { benefits.releasePoints(pointHold) }
            val now = Instant.now()
            val expiresAt = now.plus(Order.PAYMENT_WINDOW)
            val paymentId = payments.create(orderId, command.memberId, amounts.paid, command.method, expiresAt)
            val order = Order(
                orderId = orderId,
                memberId = command.memberId,
                status = OrderStatus.PENDING_PAYMENT,
                lines = lines,
                amounts = amounts,
                holds = Holds(reservationId, coupon?.holdId, pointHold),
                address = address,
                paymentId = paymentId,
                createdAt = now,
                expiresAt = expiresAt,
            )
            val inserted = tx.run { orders.insert(order, command.content()) }
            return if (inserted) order else sameRequest(orders.find(orderId) ?: throw OrderException.notFound(), command)
        } catch (e: RuntimeException) {
            for (release in undo) {
                try {
                    release()
                } catch (suppressed: RuntimeException) {
                    e.addSuppressed(suppressed)
                }
            }
            throw e
        }
    }

    /** 계산과 예약 사이에 쿠폰의 대상 그룹이 바뀌면 할인이 달라진다. 고객이 본 금액과 다르게 결제하지 않도록 거절한다. */
    private fun discounted(lines: List<OrderLine>, quote: Quote, coupon: CouponHold?): List<OrderLine> {
        if (coupon == null) return lines
        return lines.map {
            val held = coupon.discounts[it.skuId]
            if (held == null || held.total != (quote.lineDiscounts[it.skuId] ?: 0L)) {
                throw OrderException.conflict("QUOTE_CHANGED", "쿠폰 할인 금액이 바뀌었습니다. 금액을 다시 확인하고 주문하세요.")
            }
            it.discounted(held.total, held.seller)
        }
    }

    /** 멱등 키는 같은데 내용이 다르면, 고객이 바꾼 내용을 버리지 않고 오류로 알린다. */
    private fun sameRequest(order: Order, command: CreateOrderCommand): Order {
        val request = orders.findRequest(order.orderId)
        if (request != null && request != command.content()) {
            throw OrderException.conflict("IDEMPOTENCY_KEY_REUSED", "이미 쓴 Idempotency-Key로 다른 내용을 주문했습니다.")
        }
        return order
    }

    private fun priceLines(items: List<CreateOrderCommand.Item>): List<OrderLine> {
        val quantities = linkedMapOf<String, Int>()
        for (item in items) quantities.merge(item.skuId, item.quantity, Int::plus)
        val found = skus.load(quantities.keys.toList())
        return quantities.entries.mapIndexed { index, (id, quantity) ->
            val sku = found[id] ?: throw OrderException.rule("UNKNOWN_SKU", "${id}는 판매하지 않는 상품입니다.")
            OrderLine(index + 1, id, sku.productId, sku.sellerId, sku.name, quantity, sku.price)
        }
    }
}
