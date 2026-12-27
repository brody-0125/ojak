package commerce.payment.infrastructure.repository

import commerce.payment.domain.model.Payment
import commerce.payment.domain.model.PaymentMethod
import commerce.payment.domain.model.PaymentStatus
import commerce.payment.domain.port.outbound.PaymentStorePort
import commerce.payment.infrastructure.jooq.tables.records.PaymentRecord
import commerce.payment.infrastructure.jooq.tables.references.PAYMENT
import java.time.Instant
import org.jooq.DSLContext
import org.springframework.stereotype.Repository

@Repository
class PaymentStoreOutPortAdapter(private val db: DSLContext) : PaymentStorePort {
    override fun find(paymentId: String): Payment? =
        db.selectFrom(PAYMENT).where(PAYMENT.PAYMENT_ID.eq(paymentId)).fetchOne(::map)

    override fun findByTransaction(pgTransactionId: String): Payment? =
        db.selectFrom(PAYMENT).where(PAYMENT.PG_TRANSACTION_ID.eq(pgTransactionId)).fetchOne(::map)

    override fun findUnresolved(requestedBefore: Instant): List<Payment> =
        db.selectFrom(PAYMENT)
            .where(PAYMENT.APPROVAL_ID.isNotNull, PAYMENT.APPROVAL_REQUESTED_AT.lt(at(requestedBefore)))
            .orderBy(PAYMENT.APPROVAL_REQUESTED_AT)
            .limit(100)
            .fetch(::map)

    override fun lock(paymentId: String): Payment? =
        db.selectFrom(PAYMENT).where(PAYMENT.PAYMENT_ID.eq(paymentId)).forUpdate().fetchOne(::map)

    override fun lockByOrder(orderId: String): Payment? =
        db.selectFrom(PAYMENT).where(PAYMENT.ORDER_ID.eq(orderId)).forUpdate().fetchOne(::map)

    override fun insertOrGet(payment: Payment): Payment {
        db.insertInto(PAYMENT)
            .set(PAYMENT.PAYMENT_ID, payment.paymentId)
            .set(PAYMENT.ORDER_ID, payment.orderId)
            .set(PAYMENT.MEMBER_ID, payment.memberId)
            .set(PAYMENT.AMOUNT, payment.amount)
            .set(PAYMENT.REFUNDED_AMOUNT, payment.refundedAmount)
            .set(PAYMENT.METHOD, payment.method.name)
            .set(PAYMENT.STATUS, payment.status.name)
            .set(PAYMENT.EXPIRES_AT, at(payment.expiresAt))
            .onConflict(PAYMENT.ORDER_ID)
            .doNothing()
            .execute()
        return checkNotNull(lockByOrder(payment.orderId))
    }

    override fun update(payment: Payment) {
        db.update(PAYMENT)
            .set(PAYMENT.REFUNDED_AMOUNT, payment.refundedAmount)
            .set(PAYMENT.STATUS, payment.status.name)
            .set(PAYMENT.CAPTURED_AT, at(payment.capturedAt))
            .set(PAYMENT.PG_TRANSACTION_ID, payment.pgTransactionId)
            .set(PAYMENT.APPROVAL_ID, payment.approvalId)
            .set(PAYMENT.APPROVAL_REQUESTED_AT, at(payment.approvalRequestedAt))
            .where(PAYMENT.PAYMENT_ID.eq(payment.paymentId))
            .execute()
    }

    private fun map(row: PaymentRecord) = Payment(
        paymentId = row.paymentId!!,
        orderId = row.orderId!!,
        memberId = row.memberId!!,
        amount = row.amount!!,
        refundedAmount = row.refundedAmount!!,
        method = PaymentMethod.valueOf(row.method!!),
        status = PaymentStatus.valueOf(row.status!!),
        expiresAt = row.expiresAt!!.toInstant(),
        capturedAt = row.capturedAt?.toInstant(),
        pgTransactionId = row.pgTransactionId,
        approvalId = row.approvalId,
        approvalRequestedAt = row.approvalRequestedAt?.toInstant(),
    )
}
