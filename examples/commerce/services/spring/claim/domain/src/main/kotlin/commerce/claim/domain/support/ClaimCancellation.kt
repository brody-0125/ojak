package commerce.claim.domain.support

import commerce.claim.domain.model.Claim
import commerce.claim.domain.model.ClaimException
import commerce.claim.domain.model.ServiceUnavailableException
import commerce.claim.domain.port.outbound.ClaimStorePort
import commerce.claim.domain.port.outbound.OrderCancelPort
import commerce.claim.domain.port.outbound.OutboundCancelPort
import commerce.claim.domain.port.outbound.TransactionRunPort

/** 물류센터의 출고부터 막고 주문을 취소한다. 순서가 반대면 취소한 주문이 출고될 수 있다. 두 호출 모두 다시 보내도 결과가 같다. */
class ClaimCancellation(
    private val claims: ClaimStorePort,
    private val outbound: OutboundCancelPort,
    private val orders: OrderCancelPort,
    private val tx: TransactionRunPort,
) {
    fun cancel(claim: Claim): Claim {
        val next = try {
            outbound.cancel(claim.orderId)
            claim.cancelled(orders.cancel(claim.orderId))
        } catch (e: ServiceUnavailableException) {
            return claim // REQUESTED로 두면 ClaimResumeCommandIn이 이어서 처리한다.
        } catch (e: ClaimException) {
            claim.rejected(e.code, e.message.orEmpty())
        }
        return tx.run {
            val current = claims.lock(claim.claimId) ?: throw ClaimException.notFound()
            if (!current.status.open()) return@run current
            claims.update(next)
            next
        }
    }
}
