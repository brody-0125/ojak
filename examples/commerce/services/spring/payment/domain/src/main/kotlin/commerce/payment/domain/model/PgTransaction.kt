package commerce.payment.domain.model

import java.time.Instant

/** PG의 거래 기록 한 건 */
data class PgTransaction(
    val approvalId: String,
    val transactionId: String,
    val amount: Long,
    val refundedAmount: Long,
    val approvedAt: Instant,
)
