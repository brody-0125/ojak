package commerce.order.domain.port.outbound

import commerce.order.domain.model.PaymentMethod
import java.time.Instant

interface PaymentCreatePort {
    fun create(orderId: String, memberId: String, amount: Long, method: PaymentMethod, expiresAt: Instant): String
}
