package commerce.claim.domain

import commerce.claim.domain.model.Claim
import commerce.claim.domain.model.ClaimException
import commerce.claim.domain.model.ClaimStatus
import commerce.claim.domain.model.OrderSnapshot
import commerce.claim.domain.model.Refund
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertFalse
import org.junit.jupiter.api.Assertions.assertSame
import org.junit.jupiter.api.Assertions.assertThrows
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.Test

class ClaimTest {
    /** 15,900원 2개와 17,900원 1개에서 쿠폰 3,000원(1,921원과 1,079원)과 적립금 800원을 뺀 45,900원을 카드로 냈다. */
    private fun order(status: String, paid: Long): OrderSnapshot {
        val lines = listOf(OrderSnapshot.Line(1, "BLACK", 2, 0, 15900, 1921), OrderSnapshot.Line(2, "WHITE", 1, 0, 17900, 1079))
        return OrderSnapshot("ord", "mem", status, lines, paid)
    }

    private fun returning(lines: Map<Int, Int>, vararg earlier: Claim): Claim =
        Claim.returning("clm", order("DELIVERED", 45900), lines, "단순 변심", earlier.toList())

    private fun rejects(code: String, work: () -> Unit) {
        assertEquals(code, assertThrows(ClaimException::class.java) { work() }.code)
    }

    @Test
    fun `나누어 반품해도 환불 합계는 한 번에 반품한 것과 같다`() {
        val first = returning(mapOf(1 to 1)).inspected(mapOf("BLACK" to 1), emptyList())
        assertEquals(Refund(15900L - 1921 / 2, 0), first.refund)
        assertFalse(first.allLinesReturned)
        val second = returning(emptyMap(), first.refunded())
            .inspected(mapOf("BLACK" to 1, "WHITE" to 1), listOf(first.refunded()))
        assertTrue(second.allLinesReturned)
        val all = returning(emptyMap()).inspected(mapOf("BLACK" to 2, "WHITE" to 1), emptyList())
        assertEquals(Refund(45900, 800), all.refund)
        val sum = Refund(first.refund!!.payment + second.refund!!.payment, first.refund!!.point + second.refund!!.point)
        assertEquals(all.refund, sum)
    }

    @Test
    fun `결품으로 이미 돌려준 금액은 다시 돌려주지 않는다`() {
        val order = OrderSnapshot("ord", "mem", "DELIVERED", listOf(OrderSnapshot.Line(1, "BLACK", 3, 1, 10000, 3000)), 27000)
        val claim = Claim.returning("clm", order, emptyMap(), "파손", emptyList()).inspected(mapOf("BLACK" to 2), emptyList())
        assertEquals(Refund(18000, 0), claim.refund)
        assertTrue(claim.allLinesReturned)
    }

    @Test
    fun `검수에서 인정한 수량만 환불하고 모두 거절하면 끝낸다`() {
        val partly = returning(mapOf(1 to 2)).inspected(mapOf("BLACK" to 1), emptyList())
        assertEquals(1, partly.lines.first().accepted)
        assertEquals(1, returning(emptyMap(), partly.refunded()).lines.first().quantity, "인정하지 않은 상품은 다시 신청할 수 있다")
        val none = returning(mapOf(1 to 2)).inspected(emptyMap(), emptyList())
        assertEquals(ClaimStatus.REJECTED, none.status)
        assertSame(none, none.refunded())
    }

    @Test
    fun `신청할 수 없는 반품을 거절한다`() {
        rejects("RETURN_QUANTITY_EXCEEDED") { returning(mapOf(1 to 3)) }
        rejects("INVALID_REQUEST") { returning(mapOf(9 to 1)) }
        rejects("CLAIM_IN_PROGRESS") { returning(mapOf(2 to 1), returning(mapOf(1 to 1))) }
        rejects("NOT_RETURNABLE") { Claim.returning("clm", order("COMPLETED", 45900), emptyMap(), "", emptyList()) }
        val all = returning(emptyMap()).inspected(mapOf("BLACK" to 2, "WHITE" to 1), emptyList()).refunded()
        rejects("NOTHING_TO_RETURN") { returning(emptyMap(), all) }
    }

    @Test
    fun `출고한 주문은 취소할 수 없다`() {
        assertEquals(ClaimStatus.REQUESTED, Claim.cancel("clm", order("PAID", 45900), "").status)
        rejects("NOT_CANCELLABLE") { Claim.cancel("clm", order("SHIPPED", 45900), "") }
        rejects("NOT_CANCELLABLE") { Claim.cancel("clm", order("CANCELLED", 45900), "") }
    }
}
