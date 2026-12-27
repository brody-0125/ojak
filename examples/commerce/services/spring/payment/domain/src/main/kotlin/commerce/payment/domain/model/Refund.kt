package commerce.payment.domain.model

import java.time.Duration
import java.time.Instant

/** PG에 보낼 환불. 성공할 때까지 저장해 두고 다시 보낸다. late는 취소된 뒤에 승인된 결제를 돌려주는 환불이다. */
data class Refund(
    val requestId: String,
    val paymentId: String,
    val claimId: String?,
    val pgTransactionId: String,
    val amount: Long,
    val late: Boolean,
    val attempts: Int,
    val nextAttemptAt: Instant,
) {
    fun failed(now: Instant): Refund {
        val seconds = minOf(LONGEST_WAIT.toSeconds(), 1L shl minOf(attempts, 20))
        return copy(attempts = attempts + 1, nextAttemptAt = now.plusSeconds(seconds))
    }

    private companion object {
        val LONGEST_WAIT: Duration = Duration.ofMinutes(10)
    }
}
