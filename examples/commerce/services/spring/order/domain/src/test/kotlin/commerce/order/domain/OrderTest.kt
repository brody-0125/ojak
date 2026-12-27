package commerce.order.domain

import commerce.order.domain.model.Amounts
import commerce.order.domain.model.Holds
import commerce.order.domain.model.Order
import commerce.order.domain.model.OrderException
import commerce.order.domain.model.OrderLine
import commerce.order.domain.model.OrderStatus
import commerce.order.domain.model.Refunded
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertSame
import org.junit.jupiter.api.Assertions.assertThrows
import org.junit.jupiter.api.Test
import java.time.Instant

class OrderTest {
    private val pending = Order(
        "o", "m", OrderStatus.PENDING_PAYMENT, emptyList(), Amounts.of(10000, 0, 0, 0),
        Holds("r", null, null), null, "p", Instant.EPOCH, Instant.EPOCH,
    )

    @Test
    fun `늦게 도착한 피킹 이벤트는 배송중 상태를 되돌리지 않는다`() {
        val shipped = pending.paid().shipped("t")
        assertSame(shipped, shipped.preparing())
    }

    @Test
    fun `피킹이 시작되면 고객이 취소할 수 없다`() {
        val error = assertThrows(OrderException::class.java) { pending.paid().preparing().cancelledByCustomer() }
        assertEquals("PICKING_STARTED", error.code)
    }

    @Test
    fun `취소된 주문에 결제 이벤트가 와도 되살아나지 않는다`() {
        assertEquals(OrderStatus.CANCELLED, pending.cancelledByCustomer().paid().status)
    }

    @Test
    fun `반품이 진행되는 동안에는 구매 확정할 수 없다`() {
        val delivered = pending.paid().delivered("t", Instant.EPOCH)
        assertThrows(OrderException::class.java) { delivered.claimOpened("a").completed() }
        assertEquals(OrderStatus.RETURNED, delivered.claimOpened("a").claimClosed("a", emptyMap(), true).status)
        assertEquals(OrderStatus.COMPLETED, delivered.claimOpened("a").claimClosed("a", emptyMap(), false).completed().status)
    }

    @Test
    fun `반품을 접수하면 승인 이벤트가 오기 전에도 구매 확정할 수 없다`() {
        val delivered = pending.paid().delivered("t", Instant.EPOCH)
        val now = Instant.EPOCH
        val held = delivered.returnHeld("a", now).returnHeld("b", now)
        assertEquals("CLAIM_IN_PROGRESS", assertThrows(OrderException::class.java) { held.returnReleased("b").completed(now) }.code)
        assertEquals(OrderStatus.COMPLETED, held.returnReleased("a").returnReleased("b").completed(now).status)
        assertEquals(OrderStatus.COMPLETED, held.completed(now.plus(Order.RETURN_HOLD)).status)
        assertEquals(OrderStatus.COMPLETED, held.returnReleased("b").claimOpened("a").claimClosed("a", emptyMap(), false).completed(now).status)
        assertEquals("NOT_RETURNABLE", assertThrows(OrderException::class.java) { delivered.completed(now).returnHeld("a", now) }.code)
    }

    @Test
    fun `첫 반품의 이벤트가 늦게 와도 두 번째 반품의 기록은 남는다`() {
        val now = Instant.EPOCH
        val delivered = pending.paid().delivered("t", now)
        val secondHeld = delivered.returnHeld("first", now).claimOpened("first").returnHeld("second", now)
        val firstClosed = secondHeld.claimClosed("first", emptyMap(), false)
        assertEquals("CLAIM_IN_PROGRESS", assertThrows(OrderException::class.java) { firstClosed.completed(now) }.code)
        // 두 번째 승인 이벤트가 첫 완료 이벤트보다 먼저 와도 같다.
        val reordered = secondHeld.claimOpened("second").claimClosed("first", emptyMap(), false)
        assertEquals("CLAIM_IN_PROGRESS", assertThrows(OrderException::class.java) { reordered.completed(now.plus(Order.RETURN_HOLD)) }.code)
        // 완료 이벤트보다 늦게 온 승인 이벤트는 반품을 다시 열지 않는다.
        val lateApproval = delivered.returnHeld("first", now).claimClosed("first", emptyMap(), false).claimOpened("first")
        assertEquals(OrderStatus.COMPLETED, lateApproval.completed(now).status)
    }

    /** 10,000원 2개에 할인 3,001원(셀러 부담 1,001원), 30,000원 1개에 할인 2,000원. 적립금 40,000원과 카드 7,999원으로 냈다. */
    private fun paid(): Order {
        val lines = listOf(
            OrderLine(1, "A", "PA", "S1", "가", 2, 10000).discounted(3001, 1001),
            OrderLine(2, "B", "PB", null, "나", 1, 30000).discounted(2000, 0),
        )
        return pending.copy(status = OrderStatus.PAID, lines = lines, amounts = Amounts.of(50000, 5001, 40000, 3000))
    }

    @Test
    fun `결품만 취소하면 그 상품의 할인을 빼고 환불하고 배송비는 돌려주지 않는다`() {
        val first = paid().partlyCancelled(mapOf("A" to 1))
        // 10,000원에서 할인 1,500원을 뺀 8,500원. 카드로 받은 돈부터 돌려준다.
        assertEquals(Refunded(7999, 501), first.refunded)
        assertEquals(OrderStatus.PAID, first.status)
        assertEquals(1, first.lines.first().cancelledQuantity)
        assertEquals(Refunded(7999, 40000), first.cancelledByShortage().refunded)
        assertEquals(Refunded(7999, 28501), first.partlyCancelled(mapOf("B" to 1)).refunded)
    }

    @Test
    fun `취소하거나 반품한 수량의 할인은 구매 확정한 금액에서 빠진다`() {
        val returned = paid().delivered("t", Instant.EPOCH).claimOpened("a").claimClosed("a", mapOf(1 to 1), false)
        val line = returned.lines.first()
        assertEquals(1, line.remainingQuantity())
        assertEquals(1501, line.remainingDiscount())
        assertEquals(501, line.remainingSellerDiscount())
        assertEquals(0, returned.netPaid())
        assertEquals(0, returned.cancelledQuantity())
        assertEquals(Refunded(0, 0), returned.refunded, "반품한 금액은 claim이 돌려준다")
        assertEquals(0, returned.claimClosed("a", mapOf(1 to 5), false).lines.first().remainingQuantity())
    }

    @Test
    fun `적립금은 결제할 금액을 넘을 수 없다`() {
        assertThrows(OrderException::class.java) { Amounts.of(1000, 0, 2000, 0) }
    }
}
