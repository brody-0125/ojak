package commerce.claim.infrastructure.messaging

import commerce.claim.domain.model.Claim
import commerce.claim.domain.port.outbound.ClaimEventPublishPort
import commerce.claim.events.generated.ClaimCompleted
import commerce.claim.events.generated.ClaimCompletedLinesInner
import commerce.claim.events.generated.ClaimRefundRequested
import commerce.claim.events.generated.ClaimReturnApproved
import commerce.claim.events.generated.ClaimReturnApprovedLinesInner
import commerce.claim.events.generated.Topics
import commerce.support.Outbox
import java.time.OffsetDateTime
import java.time.ZoneOffset
import org.springframework.stereotype.Component
import tools.jackson.databind.json.JsonMapper

/** 메시지 키는 주문 번호다. 한 주문의 이벤트는 순서대로 전달된다. */
@Component
class ClaimEventPublishOutPortAdapter(private val outbox: Outbox, private val json: JsonMapper) : ClaimEventPublishPort {
    override fun returnApproved(claim: Claim) {
        // 검수는 상품 단위로 하므로 같은 상품이 주문에 두 줄로 있으면 합친다.
        val lines = claim.lines
            .groupingBy { it.skuId }
            .fold(0) { sum, line -> sum + line.quantity }
            .toSortedMap()
            .map { (skuId, quantity) -> ClaimReturnApprovedLinesInner(skuId = skuId, quantity = quantity) }
        val event = ClaimReturnApproved(claimId = claim.claimId, orderId = claim.orderId, lines = lines, approvedAt = now())
        append(Topics.CLAIM_RETURN_APPROVED, claim, event)
    }

    override fun refundRequested(claim: Claim) {
        val refund = requireNotNull(claim.refund)
        val event = ClaimRefundRequested(
            claimId = claim.claimId,
            orderId = claim.orderId,
            refundAmount = refund.payment,
            pointRestoreAmount = refund.point,
            requestedAt = now(),
        )
        append(Topics.CLAIM_REFUND_REQUESTED, claim, event)
    }

    override fun completed(claim: Claim) {
        val lines = claim.lines.filter { it.accepted > 0 }.map {
            ClaimCompletedLinesInner(orderLineId = it.orderLineId, skuId = it.skuId, quantity = it.accepted)
        }
        val event = ClaimCompleted(
            claimId = claim.claimId,
            orderId = claim.orderId,
            allLinesReturned = claim.allLinesReturned,
            lines = lines,
            completedAt = now(),
        )
        append(Topics.CLAIM_COMPLETED, claim, event)
    }

    private fun now(): OffsetDateTime = OffsetDateTime.now(ZoneOffset.UTC)

    private fun append(topic: String, claim: Claim, event: Any) {
        outbox.append(topic, claim.orderId, json.writeValueAsBytes(event))
    }
}
