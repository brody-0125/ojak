package commerce.claim.domain.service

import commerce.claim.domain.model.ClaimException
import commerce.claim.domain.port.inbound.ClaimCompleteCommandIn
import commerce.claim.domain.port.outbound.ClaimEventPublishPort
import commerce.claim.domain.port.outbound.ClaimStorePort
import commerce.claim.domain.port.outbound.EventRecordPort
import commerce.claim.domain.port.outbound.TransactionRunPort

class ClaimCompleteInPortAdapter(
    private val claims: ClaimStorePort,
    private val events: ClaimEventPublishPort,
    private val processed: EventRecordPort,
    private val tx: TransactionRunPort,
) : ClaimCompleteCommandIn {
    override fun complete(eventId: String, claimId: String) {
        tx.run {
            if (!processed.markFirst(eventId)) return@run
            val claim = claims.lock(claimId) ?: throw ClaimException.notFound()
            val next = claim.refunded()
            if (next === claim) return@run
            claims.update(next)
            events.completed(next)
        }
    }
}
