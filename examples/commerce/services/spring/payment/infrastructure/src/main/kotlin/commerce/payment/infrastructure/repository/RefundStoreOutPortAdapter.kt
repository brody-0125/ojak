package commerce.payment.infrastructure.repository

import commerce.payment.domain.model.Refund
import commerce.payment.domain.port.outbound.RefundStorePort
import commerce.payment.infrastructure.jooq.tables.references.REFUND
import java.math.BigDecimal
import java.time.Instant
import org.jooq.Condition
import org.jooq.DSLContext
import org.jooq.impl.DSL
import org.springframework.stereotype.Repository

@Repository
class RefundStoreOutPortAdapter(private val db: DSLContext) : RefundStorePort {
    override fun insert(refund: Refund) {
        db.insertInto(REFUND)
            .set(REFUND.REQUEST_ID, refund.requestId)
            .set(REFUND.PAYMENT_ID, refund.paymentId)
            .set(REFUND.CLAIM_ID, refund.claimId)
            .set(REFUND.PG_TRANSACTION_ID, refund.pgTransactionId)
            .set(REFUND.AMOUNT, refund.amount)
            .set(REFUND.LATE, refund.late)
            .set(REFUND.ATTEMPTS, refund.attempts)
            .set(REFUND.NEXT_ATTEMPT_AT, at(refund.nextAttemptAt))
            .onConflictDoNothing()
            .execute()
    }

    override fun findDue(now: Instant): List<Refund> =
        db.selectFrom(REFUND)
            .where(REFUND.DONE_AT.isNull, REFUND.NEXT_ATTEMPT_AT.le(at(now)))
            .orderBy(REFUND.NEXT_ATTEMPT_AT)
            .limit(100)
            .fetch {
                Refund(
                    it.requestId!!, it.paymentId!!, it.claimId, it.pgTransactionId!!, it.amount!!, it.late!!,
                    it.attempts!!, it.nextAttemptAt!!.toInstant(),
                )
            }

    override fun markDone(requestId: String): Boolean =
        db.update(REFUND)
            .set(REFUND.DONE_AT, DSL.currentOffsetDateTime())
            .where(REFUND.REQUEST_ID.eq(requestId), REFUND.DONE_AT.isNull)
            .execute() == 1

    override fun update(refund: Refund) {
        db.update(REFUND)
            .set(REFUND.ATTEMPTS, refund.attempts)
            .set(REFUND.NEXT_ATTEMPT_AT, at(refund.nextAttemptAt))
            .where(REFUND.REQUEST_ID.eq(refund.requestId))
            .execute()
    }

    override fun pendingAmount(paymentId: String): Long =
        sum(REFUND.PAYMENT_ID.eq(paymentId).and(REFUND.DONE_AT.isNull))

    override fun doneAmount(pgTransactionId: String): Long =
        sum(REFUND.PG_TRANSACTION_ID.eq(pgTransactionId).and(REFUND.DONE_AT.isNotNull))

    override fun exists(pgTransactionId: String): Boolean =
        db.fetchExists(REFUND, REFUND.PG_TRANSACTION_ID.eq(pgTransactionId))

    private fun sum(condition: Condition): Long =
        db.select(DSL.coalesce(DSL.sum(REFUND.AMOUNT), BigDecimal.ZERO))
            .from(REFUND)
            .where(condition)
            .fetchSingle()
            .value1()!!
            .toLong()
}
