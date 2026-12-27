package commerce.payment.domain.port.outbound

import commerce.payment.domain.model.Refund
import java.time.Instant

interface RefundStorePort {
    /** 요청 번호가 같은 환불이 이미 있으면 그대로 둔다. */
    fun insert(refund: Refund)

    fun findDue(now: Instant): List<Refund>

    /** 처음 끝낸 것이면 true */
    fun markDone(requestId: String): Boolean

    fun update(refund: Refund)

    /** PG에 아직 반영되지 않은 환불 금액 */
    fun pendingAmount(paymentId: String): Long

    /** PG에서 끝난 환불 금액. 취소된 뒤에 승인된 결제의 환불도 포함한다. */
    fun doneAmount(pgTransactionId: String): Long

    fun exists(pgTransactionId: String): Boolean
}
