package commerce.payment.domain.port.inbound

import commerce.payment.domain.model.Payment
import commerce.payment.domain.model.PaymentMethod
import java.time.Instant

interface PaymentCreateCommandIn {
    /** 주문마다 결제는 하나다. 같은 주문으로 다시 부르면 기존 결제를 돌려준다. */
    fun create(orderId: String, memberId: String, amount: Long, method: PaymentMethod, expiresAt: Instant): Payment
}
