package commerce.claim.domain.port.outbound

import commerce.claim.domain.model.Claim

interface ClaimEventPublishPort {
    fun returnApproved(claim: Claim)

    fun refundRequested(claim: Claim)

    fun completed(claim: Claim)
}
