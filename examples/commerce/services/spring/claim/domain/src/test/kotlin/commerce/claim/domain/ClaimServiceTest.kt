package commerce.claim.domain

import commerce.claim.domain.model.Claim
import commerce.claim.domain.model.ClaimException
import commerce.claim.domain.model.ClaimStatus
import commerce.claim.domain.model.ClaimType
import commerce.claim.domain.model.CreateClaimCommand
import commerce.claim.domain.model.OrderSnapshot
import commerce.claim.domain.model.ServiceUnavailableException
import commerce.claim.domain.model.StoredClaim
import commerce.claim.domain.port.outbound.ClaimEventPublishPort
import commerce.claim.domain.port.outbound.ClaimStorePort
import commerce.claim.domain.port.outbound.EventRecordPort
import commerce.claim.domain.port.outbound.OrderCancelPort
import commerce.claim.domain.port.outbound.OrderLoadPort
import commerce.claim.domain.port.outbound.OrderReturnHoldPort
import commerce.claim.domain.port.outbound.OutboundCancelPort
import commerce.claim.domain.port.outbound.TransactionRunPort
import commerce.claim.domain.service.ClaimCompleteInPortAdapter
import commerce.claim.domain.service.ClaimCreateInPortAdapter
import commerce.claim.domain.service.ClaimGetInPortAdapter
import commerce.claim.domain.service.ClaimInspectInPortAdapter
import commerce.claim.domain.service.ClaimResumeInPortAdapter
import commerce.claim.domain.support.ClaimCancellation
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertThrows
import org.junit.jupiter.api.Test
import java.time.Instant

class ClaimServiceTest {
    private val log = mutableListOf<String>()
    private var warehouseFails: RuntimeException? = null
    private var orderFails: RuntimeException? = null
    private var orderStatus = "PAID"

    private val stored = linkedMapOf<String, StoredClaim>()
    private val claims = object : ClaimStorePort {
        override fun find(claimId: String) = stored.values.map { it.claim }.firstOrNull { it.claimId == claimId }

        override fun lock(claimId: String) = find(claimId)

        override fun findByKey(memberId: String, idempotencyKey: String) = stored[memberId + idempotencyKey]

        override fun lockOrder(orderId: String) = Unit

        override fun findByOrder(orderId: String) = stored.values.map { it.claim }.filter { it.orderId == orderId }

        override fun insert(claim: Claim, idempotencyKey: String, request: String) =
            stored.putIfAbsent(claim.memberId + idempotencyKey, StoredClaim(claim, request)) == null

        override fun update(claim: Claim) {
            stored.replaceAll { _, saved -> if (saved.claim.claimId == claim.claimId) saved.copy(claim = claim) else saved }
        }

        override fun findUnfinishedCancels(time: Instant) =
            stored.values.map { it.claim }.filter { it.status == ClaimStatus.REQUESTED }
    }
    private val orderLoad = object : OrderLoadPort {
        override fun find(orderId: String) =
            OrderSnapshot(orderId, "mem", orderStatus, listOf(OrderSnapshot.Line(1, "SKU", 1, 0, 10000, 0)), 13000)
    }
    private val orderCancel = object : OrderCancelPort {
        override fun cancel(orderId: String): Long {
            orderFails?.let { throw it }
            log += "order"
            return 13000
        }
    }
    private var holdFails: RuntimeException? = null
    private val returnHold = object : OrderReturnHoldPort {
        override fun hold(orderId: String, claimId: String) {
            holdFails?.let { throw it }
            log += "hold"
        }

        override fun release(orderId: String, claimId: String) {
            log += "release"
        }
    }
    private val outbound = object : OutboundCancelPort {
        override fun cancel(orderId: String) {
            warehouseFails?.let { throw it }
            log += "wms"
        }
    }
    private val events = object : ClaimEventPublishPort {
        override fun returnApproved(claim: Claim) {
            log += "approved"
        }

        override fun refundRequested(claim: Claim) {
            log += "refund ${claim.refund!!.payment}"
        }

        override fun completed(claim: Claim) {
            log += "completed ${claim.allLinesReturned}"
        }
    }
    private val processed = object : EventRecordPort {
        private val seen = mutableSetOf<String>()

        override fun markFirst(eventId: String) = seen.add(eventId)
    }
    private val tx = object : TransactionRunPort {
        override fun <T> run(work: () -> T): T = work()
    }

    private val cancellation = ClaimCancellation(claims, outbound, orderCancel, tx)
    private val creation = ClaimCreateInPortAdapter(claims, orderLoad, events, cancellation, tx, returnHold)
    private val get = ClaimGetInPortAdapter(claims)
    private val resume = ClaimResumeInPortAdapter(claims, cancellation)
    private val inspection = ClaimInspectInPortAdapter(claims, events, processed, tx)
    private val completion = ClaimCompleteInPortAdapter(claims, events, processed, tx)

    private fun create(key: String, member: String, type: ClaimType): Claim =
        creation.create(CreateClaimCommand(key, member, "ord", type, emptyMap(), "사유"))

    private fun rejects(code: String, work: () -> Unit) {
        assertEquals(code, assertThrows(ClaimException::class.java) { work() }.code)
    }

    @Test
    fun `물류센터를 먼저 막고 주문을 취소한다`() {
        val claim = create("k", "mem", ClaimType.CANCEL)
        assertEquals(ClaimStatus.COMPLETED, claim.status)
        assertEquals(13000, claim.refund!!.payment)
        assertEquals(claim, create("k", "mem", ClaimType.CANCEL))
        assertEquals(listOf("wms", "order"), log)
    }

    @Test
    fun `피킹을 시작했으면 주문을 건드리지 않고 거절한다`() {
        warehouseFails = ClaimException.conflict("PICKING_STARTED", "")
        rejects("PICKING_STARTED") { create("k", "mem", ClaimType.CANCEL) }
        rejects("PICKING_STARTED") { create("k", "mem", ClaimType.CANCEL) }
        assertEquals(emptyList<String>(), log)
    }

    @Test
    fun `주문이 응답하지 않으면 접수해 두고 나중에 이어서 취소한다`() {
        orderFails = ServiceUnavailableException("", RuntimeException())
        val claim = create("k", "mem", ClaimType.CANCEL)
        assertEquals(ClaimStatus.REQUESTED, claim.status)
        rejects("CLAIM_IN_PROGRESS") { create("k2", "mem", ClaimType.CANCEL) }
        orderFails = null
        resume.resume()
        assertEquals(ClaimStatus.COMPLETED, get.get(claim.claimId, "mem").status)
        assertEquals(listOf("wms", "wms", "order"), log)
    }

    @Test
    fun `남의 주문과 다른 내용의 멱등 키를 거절한다`() {
        rejects("ORDER_NOT_CLAIMABLE") { create("k", "other", ClaimType.CANCEL) }
        val claim = create("k", "mem", ClaimType.CANCEL)
        rejects("IDEMPOTENCY_KEY_REUSED") { create("k", "mem", ClaimType.RETURN) }
        rejects("CLAIM_NOT_FOUND") { get.get(claim.claimId, "other") }
    }

    @Test
    fun `반품은 검수하고 환불한 뒤에 끝난다`() {
        orderStatus = "DELIVERED"
        val claim = create("k", "mem", ClaimType.RETURN)
        inspection.inspect("e1", claim.claimId, mapOf("SKU" to 1))
        inspection.inspect("e1", claim.claimId, mapOf("SKU" to 1))
        inspection.inspect("e2", claim.claimId, mapOf("SKU" to 1))
        assertEquals(ClaimStatus.REFUNDING, get.get(claim.claimId, "mem").status)
        completion.complete("e3", claim.claimId)
        completion.complete("e4", claim.claimId)
        assertEquals(listOf("hold", "approved", "refund 10000", "completed true"), log)
    }

    @Test
    fun `검수에서 거절해도 주문에 끝났다고 알린다`() {
        orderStatus = "DELIVERED"
        inspection.inspect("e1", create("k", "mem", ClaimType.RETURN).claimId, emptyMap())
        assertEquals(listOf("hold", "approved", "completed false"), log)
    }

    @Test
    fun `구매 확정이 먼저면 반품을 저장하지 않는다`() {
        orderStatus = "DELIVERED"
        holdFails = ClaimException.conflict("NOT_RETURNABLE", "")
        rejects("NOT_RETURNABLE") { create("k", "mem", ClaimType.RETURN) }
        assertEquals(listOf("release"), log)
        assertEquals(0, stored.size)
    }

    @Test
    fun `주문의 응답을 받지 못해도 기록을 푼다`() {
        orderStatus = "DELIVERED"
        holdFails = ServiceUnavailableException("", RuntimeException())
        assertThrows(ServiceUnavailableException::class.java) { create("k", "mem", ClaimType.RETURN) }
        assertEquals(listOf("release"), log)
        assertEquals(0, stored.size)
    }

    @Test
    fun `반품을 저장하지 못하면 주문의 기록을 푼다`() {
        orderStatus = "DELIVERED"
        create("k", "mem", ClaimType.RETURN)
        rejects("CLAIM_IN_PROGRESS") { create("k2", "mem", ClaimType.RETURN) }
        assertEquals(listOf("hold", "approved", "hold", "release"), log)
    }
}
