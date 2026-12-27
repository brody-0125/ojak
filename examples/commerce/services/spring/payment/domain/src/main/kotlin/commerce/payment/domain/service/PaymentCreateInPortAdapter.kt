package commerce.payment.domain.service

import commerce.payment.domain.model.Payment
import commerce.payment.domain.model.PaymentException
import commerce.payment.domain.model.PaymentMethod
import commerce.payment.domain.port.inbound.PaymentCreateCommandIn
import commerce.payment.domain.port.outbound.PaymentStorePort
import commerce.payment.domain.port.outbound.TransactionRunPort
import java.time.Instant
import java.util.UUID

class PaymentCreateInPortAdapter(
    private val payments: PaymentStorePort,
    private val tx: TransactionRunPort,
) : PaymentCreateCommandIn {
    override fun create(orderId: String, memberId: String, amount: Long, method: PaymentMethod, expiresAt: Instant): Payment {
        if ((method == PaymentMethod.POINT_ONLY) != (amount == 0L)) {
            throw PaymentException.rule("PAYMENT_METHOD_MISMATCH", "금액과 결제 수단이 맞지 않습니다.")
        }
        val id = "pay_" + UUID.randomUUID().toString().replace("-", "")
        val payment = tx.run { payments.insertOrGet(Payment.ready(id, orderId, memberId, amount, method, expiresAt)) }
        // 주문을 저장하지 못하고 끝난 요청의 결제가 남아 있을 수 있다. 그대로 돌려주면 주문과 다른 금액을 결제한다.
        if (payment.amount != amount || payment.method != method || payment.memberId != memberId) {
            throw PaymentException.conflict("PAYMENT_MISMATCH", "같은 주문 번호로 금액이나 결제 수단이 다른 결제가 있습니다.")
        }
        return payment
    }
}
