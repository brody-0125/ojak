package commerce.payment.domain.service

import commerce.payment.domain.model.PaymentMethod
import commerce.payment.domain.model.PgUnavailableException
import commerce.payment.domain.port.inbound.ApprovalResolveCommandIn
import commerce.payment.domain.port.outbound.PaymentStorePort
import commerce.payment.domain.port.outbound.PgCallPort
import commerce.payment.domain.support.ApprovalSettlement
import java.time.Duration
import java.time.Instant

class ApprovalResolveInPortAdapter(
    private val payments: PaymentStorePort,
    private val pg: PgCallPort,
    private val approvals: ApprovalSettlement,
) : ApprovalResolveCommandIn {
    override fun resolve() {
        val now = Instant.now()
        for (payment in payments.findUnresolved(now.minus(ASK_AFTER))) {
            try {
                val approved = if (payment.method == PaymentMethod.POINT_ONLY) {
                    ""
                } else {
                    pg.findApproved(requireNotNull(payment.approvalId))
                }
                val givenUp = requireNotNull(payment.approvalRequestedAt).isBefore(now.minus(GIVE_UP_AFTER))
                if (approved != null || givenUp) approvals.settle(payment, approved)
            } catch (e: PgUnavailableException) {
                return // PG가 응답하지 않으면 다음 차례에 다시 물어본다.
            }
        }
    }

    companion object {
        /** 이보다 짧으면 아직 응답을 기다리는 요청일 수 있다. PG 호출의 제한 시간보다 길어야 한다. */
        val ASK_AFTER: Duration = Duration.ofSeconds(10)

        /** PG에 늦게 도착한 요청이 승인될 수 있으므로, 이 시간이 지난 뒤에만 승인되지 않았다고 판단한다. */
        val GIVE_UP_AFTER: Duration = Duration.ofMinutes(1)
    }
}
