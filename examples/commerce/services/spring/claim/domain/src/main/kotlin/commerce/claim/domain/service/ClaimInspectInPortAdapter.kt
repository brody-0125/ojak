package commerce.claim.domain.service

import commerce.claim.domain.model.ClaimException
import commerce.claim.domain.model.ClaimStatus
import commerce.claim.domain.port.inbound.ClaimInspectCommandIn
import commerce.claim.domain.port.outbound.ClaimEventPublishPort
import commerce.claim.domain.port.outbound.ClaimStorePort
import commerce.claim.domain.port.outbound.EventRecordPort
import commerce.claim.domain.port.outbound.TransactionRunPort

class ClaimInspectInPortAdapter(
    private val claims: ClaimStorePort,
    private val events: ClaimEventPublishPort,
    private val processed: EventRecordPort,
    private val tx: TransactionRunPort,
) : ClaimInspectCommandIn {
    override fun inspect(eventId: String, claimId: String, accepted: Map<String, Int>) {
        tx.run {
            if (!processed.markFirst(eventId)) return@run
            val claim = claims.lock(claimId) ?: throw ClaimException.notFound()
            val earlier = claims.findByOrder(claim.orderId).filter { it.claimId != claimId }
            val next = claim.inspected(accepted, earlier)
            if (next === claim) return@run
            claims.update(next)
            // 거절도 알려야 주문이 자동 구매 확정을 다시 시작한다.
            if (next.status == ClaimStatus.REFUNDING) events.refundRequested(next) else events.completed(next)
        }
    }
}
