package commerce.payment.domain.port.outbound

import commerce.payment.domain.model.PgTransaction
import java.time.Instant

/** 외부 PG. 요청 번호가 같으면 한 번만 처리된다. 결과를 알 수 없으면 PgUnavailableException을 던진다. */
interface PgCallPort {
    fun approve(approvalId: String, amount: Long, pgToken: String): String

    /** 승인된 거래를 찾는다. 승인하지 않은 요청이면 null이다. */
    fun findApproved(approvalId: String): String?

    fun refund(requestId: String, transactionId: String, amount: Long)

    fun transactionsSince(from: Instant): List<PgTransaction>
}
