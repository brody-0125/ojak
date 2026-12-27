package commerce.payment.api.adapter

import commerce.payment.domain.port.inbound.ApprovalResolveCommandIn
import commerce.payment.domain.port.inbound.RefundSendCommandIn
import commerce.payment.domain.port.inbound.TransactionReconcileCommandIn
import java.time.Duration
import java.time.Instant
import org.springframework.beans.factory.annotation.Value
import org.springframework.scheduling.annotation.Scheduled
import org.springframework.stereotype.Component

/** 바로 끝내지 못한 결제와 환불을 뒤에서 마무리한다. */
@Component
class PaymentSettlementScheduler(
    private val approvals: ApprovalResolveCommandIn,
    private val refunds: RefundSendCommandIn,
    private val transactions: TransactionReconcileCommandIn,
    @Value("\${reconcile.grace}") private val grace: Duration,
) {
    @Scheduled(fixedDelay = 1000)
    fun resolveApprovals() = approvals.resolve()

    @Scheduled(fixedDelay = 500)
    fun sendRefunds() = refunds.send()

    /** 자정 전후의 거래를 빠뜨리지 않도록 이틀 치를 비교한다. */
    @Scheduled(cron = "\${reconcile.cron}")
    fun reconcile() = transactions.reconcile(Instant.now().minus(Duration.ofDays(2)), grace)
}
