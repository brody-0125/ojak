package commerce.claim.domain.port.inbound

import commerce.claim.domain.model.Claim

interface ClaimGetQueryIn {
    fun get(claimId: String, memberId: String): Claim
}
