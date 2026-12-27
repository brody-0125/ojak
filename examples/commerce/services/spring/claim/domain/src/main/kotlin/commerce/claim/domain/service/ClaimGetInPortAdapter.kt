package commerce.claim.domain.service

import commerce.claim.domain.model.Claim
import commerce.claim.domain.model.ClaimException
import commerce.claim.domain.port.inbound.ClaimGetQueryIn
import commerce.claim.domain.port.outbound.ClaimStorePort

class ClaimGetInPortAdapter(private val claims: ClaimStorePort) : ClaimGetQueryIn {
    override fun get(claimId: String, memberId: String): Claim =
        claims.find(claimId)?.takeIf { it.memberId == memberId } ?: throw ClaimException.notFound()
}
