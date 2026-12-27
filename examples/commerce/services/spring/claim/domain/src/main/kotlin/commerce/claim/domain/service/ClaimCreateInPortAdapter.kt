package commerce.claim.domain.service

import commerce.claim.domain.model.Claim
import commerce.claim.domain.model.ClaimException
import commerce.claim.domain.model.ClaimStatus
import commerce.claim.domain.model.ClaimType
import commerce.claim.domain.model.CreateClaimCommand
import commerce.claim.domain.model.OrderSnapshot
import commerce.claim.domain.port.inbound.ClaimCreateCommandIn
import commerce.claim.domain.port.outbound.ClaimEventPublishPort
import commerce.claim.domain.port.outbound.ClaimStorePort
import commerce.claim.domain.port.outbound.OrderLoadPort
import commerce.claim.domain.port.outbound.OrderReturnHoldPort
import commerce.claim.domain.port.outbound.TransactionRunPort
import commerce.claim.domain.support.ClaimCancellation
import java.util.UUID

class ClaimCreateInPortAdapter(
    private val claims: ClaimStorePort,
    private val orders: OrderLoadPort,
    private val events: ClaimEventPublishPort,
    private val cancellation: ClaimCancellation,
    private val tx: TransactionRunPort,
    private val returns: OrderReturnHoldPort,
) : ClaimCreateCommandIn {
    override fun create(command: CreateClaimCommand): Claim {
        if (command.type == ClaimType.CANCEL && command.lines.isNotEmpty()) {
            throw ClaimException.invalid("주문 취소는 전체만 할 수 있습니다. lines를 빼고 신청하세요.")
        }
        // 저장한 값과 비교하므로 형식을 바꾸지 않는다.
        val request = "${command.orderId} ${command.type} ${command.lines.toSortedMap()}"
        replay(command, request)?.let { return it }
        // 남의 주문인지 알 수 없도록 없는 주문과 같은 오류를 보낸다.
        val order = orders.find(command.orderId)?.takeIf { it.memberId == command.memberId }
            ?: throw ClaimException.conflict("ORDER_NOT_CLAIMABLE", "신청할 수 있는 주문이 아닙니다.")
        val id = "clm_" + UUID.randomUUID().toString().replace("-", "")
        val created = save(id, order, command, request) ?: return requireNotNull(replay(command, request))
        return if (command.type == ClaimType.CANCEL) answer(cancellation.cancel(created)) else created
    }

    /** 반품은 저장하면 바로 승인이므로, 먼저 주문에 기록하고 저장하지 못하면 기록을 푼다. */
    private fun save(id: String, order: OrderSnapshot, command: CreateClaimCommand, request: String): Claim? {
        if (command.type != ClaimType.RETURN) return tx.run { store(id, order, command, request) }
        var saved: Claim? = null
        try {
            // order가 기록한 뒤 응답을 못 받아도 기록을 풀어야 하므로 여기 안에서 부른다.
            returns.hold(command.orderId, id)
            saved = tx.run { store(id, order, command, request) }
        } finally {
            // 풀지 못해도 신청의 결과는 그대로 알린다. 남은 기록은 order에서 기한이 지나면 풀린다.
            if (saved == null) runCatching { returns.release(command.orderId, id) }
        }
        return saved
    }

    /** 같은 요청이 동시에 와서 먼저 저장됐으면 null이다. */
    private fun store(id: String, order: OrderSnapshot, command: CreateClaimCommand, request: String): Claim? {
        claims.lockOrder(command.orderId)
        val earlier = claims.findByOrder(command.orderId)
        if (claims.findByKey(command.memberId, command.idempotencyKey) != null) return null
        val claim = if (command.type == ClaimType.RETURN) {
            Claim.returning(id, order, command.lines, command.reason, earlier).also { events.returnApproved(it) }
        } else {
            if (earlier.any { it.status.open() }) {
                throw ClaimException.conflict("CLAIM_IN_PROGRESS", "이 주문에 처리 중인 신청이 있습니다.")
            }
            Claim.cancel(id, order, command.reason)
        }
        return if (claims.insert(claim, command.idempotencyKey, request)) claim else null
    }

    private fun replay(command: CreateClaimCommand, request: String): Claim? {
        val stored = claims.findByKey(command.memberId, command.idempotencyKey) ?: return null
        if (stored.request != request) {
            throw ClaimException.conflict("IDEMPOTENCY_KEY_REUSED", "이미 쓴 Idempotency-Key로 다른 내용을 신청했습니다.")
        }
        return answer(stored.claim)
    }

    /** 신청할 때 바로 거절한 취소는 오류로 알린다. */
    private fun answer(claim: Claim): Claim {
        if (claim.type == ClaimType.CANCEL && claim.status == ClaimStatus.REJECTED) {
            val rejection = requireNotNull(claim.rejection)
            throw ClaimException.conflict(rejection.code, rejection.message)
        }
        return claim
    }
}
