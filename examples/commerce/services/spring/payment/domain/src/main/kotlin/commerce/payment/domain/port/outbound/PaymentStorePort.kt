package commerce.payment.domain.port.outbound

import commerce.payment.domain.model.Payment
import java.time.Instant

interface PaymentStorePort {
    fun find(paymentId: String): Payment?

    fun findByTransaction(pgTransactionId: String): Payment?

    fun lock(paymentId: String): Payment?

    fun lockByOrder(orderId: String): Payment?

    /** 같은 주문의 결제가 이미 있으면 그 결제를 돌려준다. */
    fun insertOrGet(payment: Payment): Payment

    fun update(payment: Payment)

    /** 승인 결과를 모르는 채 이 시각보다 오래된 결제 */
    fun findUnresolved(requestedBefore: Instant): List<Payment>
}
