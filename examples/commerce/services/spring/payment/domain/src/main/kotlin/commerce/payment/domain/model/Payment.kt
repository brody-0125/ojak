package commerce.payment.domain.model

import java.time.Instant

/** approvalId는 결과를 아직 확인하지 못한 PG 승인 요청의 번호다. 결과를 알면 지운다. */
data class Payment(
    val paymentId: String,
    val orderId: String,
    val memberId: String,
    val amount: Long,
    val refundedAmount: Long,
    val method: PaymentMethod,
    val status: PaymentStatus,
    val expiresAt: Instant,
    val capturedAt: Instant? = null,
    val pgTransactionId: String? = null,
    val approvalId: String? = null,
    val approvalRequestedAt: Instant? = null,
) {
    /** 확인 중에 다시 누르면 같은 승인 번호를 쓴다. 그래서 PG에서 두 번 승인되지 않는다. */
    fun confirming(newApprovalId: String, now: Instant): Payment {
        if (status == PaymentStatus.CONFIRMING) return this
        if (status != PaymentStatus.READY) throw PaymentException.conflict("PAYMENT_CLOSED", "이미 끝난 결제입니다.")
        if (now.isAfter(expiresAt)) throw PaymentException.conflict("PAYMENT_EXPIRED", "결제 기한이 지났습니다.")
        return copy(
            status = PaymentStatus.CONFIRMING,
            capturedAt = null,
            pgTransactionId = null,
            approvalId = newApprovalId,
            approvalRequestedAt = now,
        )
    }

    fun captured(transactionId: String?, at: Instant): Payment = copy(
        status = PaymentStatus.CAPTURED,
        refundedAmount = 0,
        capturedAt = at,
        pgTransactionId = transactionId,
        approvalId = null,
        approvalRequestedAt = null,
    )

    /** PG가 승인하지 않은 것을 확인했다. 취소된 결제는 그대로 두고, 나머지는 다시 결제할 수 있게 한다. */
    fun notApproved(): Payment = copy(
        status = if (status == PaymentStatus.CONFIRMING) PaymentStatus.READY else status,
        approvalId = null,
        approvalRequestedAt = null,
    )

    /** 승인 결과를 모르면 승인 번호를 남겨 둔다. 나중에 승인된 것을 확인하면 환불한다. */
    fun cancelled(): Payment =
        copy(status = PaymentStatus.CANCELLED, refundedAmount = 0, capturedAt = null, pgTransactionId = null)

    fun refunded(value: Long): Payment {
        val total = refundedAmount + value
        if (total > amount) throw PaymentException.rule("REFUND_EXCEEDS_AMOUNT", "환불 금액이 결제 금액보다 많습니다.")
        return copy(
            status = if (total == amount) PaymentStatus.REFUNDED else PaymentStatus.PARTIALLY_REFUNDED,
            refundedAmount = total,
        )
    }

    fun refundable(): Long = if (isCaptured()) amount - refundedAmount else 0

    fun isCaptured(): Boolean = status == PaymentStatus.CAPTURED || status == PaymentStatus.PARTIALLY_REFUNDED

    companion object {
        fun ready(paymentId: String, orderId: String, memberId: String, amount: Long, method: PaymentMethod, expiresAt: Instant) =
            Payment(paymentId, orderId, memberId, amount, 0, method, PaymentStatus.READY, expiresAt)
    }
}
