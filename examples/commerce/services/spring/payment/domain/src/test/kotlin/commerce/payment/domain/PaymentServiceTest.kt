package commerce.payment.domain

import commerce.payment.domain.model.Payment
import commerce.payment.domain.model.PaymentException
import commerce.payment.domain.model.PaymentMethod
import commerce.payment.domain.model.PaymentStatus
import commerce.payment.domain.model.PgTransaction
import commerce.payment.domain.model.PgUnavailableException
import commerce.payment.domain.model.Refund
import commerce.payment.domain.port.outbound.EventRecordPort
import commerce.payment.domain.port.outbound.MismatchReportPort
import commerce.payment.domain.port.outbound.PaymentEventPublishPort
import commerce.payment.domain.port.outbound.PaymentStorePort
import commerce.payment.domain.port.outbound.PgCallPort
import commerce.payment.domain.port.outbound.RefundStorePort
import commerce.payment.domain.port.outbound.TransactionRunPort
import commerce.payment.domain.service.ApprovalResolveInPortAdapter
import commerce.payment.domain.service.PaymentCancelInPortAdapter
import commerce.payment.domain.service.PaymentConfirmInPortAdapter
import commerce.payment.domain.service.PaymentCreateInPortAdapter
import commerce.payment.domain.service.PaymentGetInPortAdapter
import commerce.payment.domain.service.PaymentRefundInPortAdapter
import commerce.payment.domain.service.RefundSendInPortAdapter
import commerce.payment.domain.service.TransactionReconcileInPortAdapter
import commerce.payment.domain.support.ApprovalSettlement
import commerce.payment.domain.support.RefundRegistration
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertNull
import org.junit.jupiter.api.Assertions.assertThrows
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.Test
import java.time.Duration
import java.time.Instant

class PaymentServiceTest {
    private val store = Store()
    private val refunds = Refunds()
    private val pg = Pg()
    private val events = mutableListOf<String>()
    private val mismatches = mutableListOf<String>()

    private val publisher = object : PaymentEventPublishPort {
        override fun captured(payment: Payment) {
            events += "captured"
        }

        override fun refunded(payment: Payment, amount: Long, claimId: String?) {
            events += "refunded $amount"
        }
    }
    private val processed = object : EventRecordPort {
        private val seen = mutableSetOf<String>()

        override fun markFirst(eventId: String) = seen.add(eventId)
    }
    private val tx = object : TransactionRunPort {
        override fun <T> run(work: () -> T): T = work()
    }
    private val reporter = object : MismatchReportPort {
        override fun report(pgTransactionId: String, detail: String) {
            mismatches += pgTransactionId
        }
    }

    private val registration = RefundRegistration(store, refunds, publisher)
    private val approvals = ApprovalSettlement(store, refunds, publisher, tx)
    private val create = PaymentCreateInPortAdapter(store, tx)
    private val confirm = PaymentConfirmInPortAdapter(store, pg, approvals, tx)
    private val get = PaymentGetInPortAdapter(store)
    private val cancel = PaymentCancelInPortAdapter(store, refunds, registration, processed, tx)
    private val refund = PaymentRefundInPortAdapter(store, registration, processed, tx)
    private val resolve = ApprovalResolveInPortAdapter(store, pg, approvals)
    private val send = RefundSendInPortAdapter(store, refunds, pg, publisher, tx)
    private val reconcile = TransactionReconcileInPortAdapter(store, refunds, pg, reporter)

    private val id = create.create("o", "m", 15900, PaymentMethod.CARD, Instant.now().plusSeconds(900)).paymentId

    @Test
    fun `승인 응답을 받지 못하면 나중에 PG에 물어보고 결제를 끝낸다`() {
        pg.loseResponse = true
        assertEquals(PaymentStatus.CONFIRMING, confirm.confirm(id, "m", "t").status)
        store.age(Duration.ofSeconds(11))
        resolve.resolve()
        assertEquals(PaymentStatus.CAPTURED, get.get(id).status)
        assertEquals(listOf("captured"), events)
    }

    @Test
    fun `결과를 모르는 동안 주문이 취소되면 승인된 돈을 돌려준다`() {
        pg.loseResponse = true
        confirm.confirm(id, "m", "t")
        cancel.cancel("e", "o")
        store.age(Duration.ofSeconds(11))
        resolve.resolve()
        send.send()
        assertEquals(PaymentStatus.CANCELLED, get.get(id).status)
        assertEquals(0, pg.balance())
        assertNull(get.get(id).approvalId)
    }

    @Test
    fun `PG에 도착하지 않은 승인은 기다린 뒤에 다시 결제할 수 있다`() {
        pg.down = true
        confirm.confirm(id, "m", "t")
        pg.down = false
        store.age(Duration.ofSeconds(11))
        resolve.resolve()
        assertEquals(PaymentStatus.CONFIRMING, get.get(id).status)
        store.age(Duration.ofMinutes(2))
        resolve.resolve()
        assertEquals(PaymentStatus.READY, get.get(id).status)
        assertEquals(PaymentStatus.CAPTURED, confirm.confirm(id, "m", "t").status)
    }

    @Test
    fun `같은 주문의 결제는 하나이고 금액이나 수단이 다르면 거절한다`() {
        val expiresAt = Instant.now().plusSeconds(900)
        assertEquals(id, create.create("o", "m", 15900, PaymentMethod.CARD, expiresAt).paymentId)
        val amount = assertThrows(PaymentException::class.java) {
            create.create("o", "m", 31800, PaymentMethod.CARD, expiresAt)
        }
        assertEquals("PAYMENT_MISMATCH", amount.code)
        val method = assertThrows(PaymentException::class.java) {
            create.create("o", "m", 0, PaymentMethod.POINT_ONLY, expiresAt)
        }
        assertEquals("PAYMENT_MISMATCH", method.code)
    }

    @Test
    fun `거절된 뒤에는 새 승인 번호로 다시 결제한다`() {
        assertThrows(PaymentException::class.java) { confirm.confirm(id, "m", "fail") }
        assertEquals(PaymentStatus.CAPTURED, confirm.confirm(id, "m", "t").status)
        assertEquals(2, pg.asked.size)
    }

    @Test
    fun `PG가 멈춰도 환불을 잃지 않고 두 번 환불하지 않는다`() {
        confirm.confirm(id, "m", "t")
        pg.down = true
        cancel.cancel("e", "o")
        send.send()
        assertEquals(PaymentStatus.CAPTURED, get.get(id).status)
        assertEquals(1, refunds.rows.getValue("e").attempts)
        pg.down = false
        refunds.rows.computeIfPresent("e") { _, saved -> saved.copy(nextAttemptAt = Instant.EPOCH) }
        send.send()
        send.send()
        assertEquals(PaymentStatus.REFUNDED, get.get(id).status)
        assertEquals(listOf("captured", "refunded 15900"), events)
        assertEquals(0, pg.balance())
    }

    @Test
    fun `보내지 않은 환불까지 더해 결제 금액을 넘을 수 없다`() {
        confirm.confirm(id, "m", "t")
        refund.refund("e1", "o", "c1", 10000)
        assertThrows(PaymentException::class.java) { refund.refund("e2", "o", "c2", 10000) }
        cancel.cancel("e3", "o")
        send.send()
        assertEquals(0, pg.balance())
    }

    @Test
    fun `PG에만 있는 승인을 찾아낸다`() {
        confirm.confirm(id, "m", "t")
        reconcile.reconcile(Instant.EPOCH, Duration.ZERO)
        assertTrue(mismatches.isEmpty())
        pg.approve("unknown", 5000, "t")
        reconcile.reconcile(Instant.EPOCH, Duration.ZERO)
        assertEquals(listOf("tx_unknown"), mismatches)
    }

    private class Pg : PgCallPort {
        val approved = mutableMapOf<String, Long>()
        val refunded = mutableMapOf<String, Long>()
        val asked = mutableSetOf<String>()
        var loseResponse = false
        var down = false

        fun balance(): Long = approved.values.sum() - refunded.values.sum()

        override fun approve(approvalId: String, amount: Long, pgToken: String): String {
            if (down) throw PgUnavailableException("down", null)
            asked += approvalId
            if (pgToken == "fail") throw PaymentException.rule("PAYMENT_DECLINED", "거절")
            approved[approvalId] = amount
            if (loseResponse) throw PgUnavailableException("lost", null)
            return "tx_$approvalId"
        }

        override fun findApproved(approvalId: String): String? =
            if (approvalId in approved) "tx_$approvalId" else null

        override fun refund(requestId: String, transactionId: String, amount: Long) {
            if (down) throw PgUnavailableException("down", null)
            refunded[requestId] = amount
        }

        override fun transactionsSince(from: Instant): List<PgTransaction> =
            approved.map { (id, amount) -> PgTransaction(id, "tx_$id", amount, 0, Instant.EPOCH) }
    }

    private class Store : PaymentStorePort {
        private var row: Payment? = null

        fun age(by: Duration) {
            row = row!!.copy(approvalRequestedAt = row!!.approvalRequestedAt!!.minus(by))
        }

        override fun find(paymentId: String) = row

        override fun findByTransaction(pgTransactionId: String) = row?.takeIf { it.pgTransactionId == pgTransactionId }

        override fun lock(paymentId: String) = row

        override fun lockByOrder(orderId: String) = row

        override fun insertOrGet(payment: Payment): Payment = row ?: payment.also { row = it }

        override fun update(payment: Payment) {
            row = payment
        }

        override fun findUnresolved(requestedBefore: Instant): List<Payment> =
            listOfNotNull(row?.takeIf { it.approvalId != null && it.approvalRequestedAt!!.isBefore(requestedBefore) })
    }

    private class Refunds : RefundStorePort {
        val rows = mutableMapOf<String, Refund>()
        private val done = mutableSetOf<String>()

        override fun insert(refund: Refund) {
            rows.putIfAbsent(refund.requestId, refund)
        }

        override fun findDue(now: Instant): List<Refund> =
            rows.values.filter { it.requestId !in done && !it.nextAttemptAt.isAfter(now) }

        override fun markDone(requestId: String) = done.add(requestId)

        override fun update(refund: Refund) {
            rows[refund.requestId] = refund
        }

        override fun pendingAmount(paymentId: String): Long =
            rows.values.filter { it.requestId !in done }.sumOf { it.amount }

        override fun doneAmount(pgTransactionId: String): Long = 0

        override fun exists(pgTransactionId: String) = rows.values.any { it.pgTransactionId == pgTransactionId }
    }
}
