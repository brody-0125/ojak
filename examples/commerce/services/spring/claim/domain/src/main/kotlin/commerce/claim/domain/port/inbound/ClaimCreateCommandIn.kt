package commerce.claim.domain.port.inbound

import commerce.claim.domain.model.Claim
import commerce.claim.domain.model.CreateClaimCommand

interface ClaimCreateCommandIn {
    /** 취소 처리 중에 다른 서비스가 응답하지 않으면 REQUESTED로 돌려주고 나중에 이어서 처리한다. */
    fun create(command: CreateClaimCommand): Claim
}
