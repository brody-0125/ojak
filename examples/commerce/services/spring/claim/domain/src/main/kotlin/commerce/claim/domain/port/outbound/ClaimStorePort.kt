package commerce.claim.domain.port.outbound

import commerce.claim.domain.model.Claim
import commerce.claim.domain.model.StoredClaim
import java.time.Instant

interface ClaimStorePort {
    fun find(claimId: String): Claim?

    fun lock(claimId: String): Claim?

    fun findByKey(memberId: String, idempotencyKey: String): StoredClaim?

    /** 한 주문의 신청을 차례로 처리하도록 트랜잭션이 끝날 때까지 잠근다. */
    fun lockOrder(orderId: String)

    fun findByOrder(orderId: String): List<Claim>

    /** 같은 회원이 같은 키로 먼저 저장했으면 false */
    fun insert(claim: Claim, idempotencyKey: String, request: String): Boolean

    fun update(claim: Claim)

    /** time보다 먼저 접수했고 아직 끝나지 않은 취소 */
    fun findUnfinishedCancels(time: Instant): List<Claim>
}
