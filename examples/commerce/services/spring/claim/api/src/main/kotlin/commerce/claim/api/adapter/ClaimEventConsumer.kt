package commerce.claim.api.adapter

import commerce.claim.domain.port.inbound.ClaimCompleteCommandIn
import commerce.claim.domain.port.inbound.ClaimInspectCommandIn
import commerce.claim.events.generated.PaymentRefunded
import commerce.claim.events.generated.Topics
import commerce.wms.v1.ReturnInspected
import org.springframework.kafka.annotation.KafkaListener
import org.springframework.messaging.handler.annotation.Header
import org.springframework.messaging.handler.annotation.Payload
import org.springframework.stereotype.Component

/**
 * 메시지 타입은 여기서 끝내고 domain에는 값만 넘긴다. @Payload에 생성한 타입을 적으면 공통 코드가 변환한다.
 * 원문이 필요하면 ByteArray로 받는다.
 */
@Component
class ClaimEventConsumer(
    private val inspection: ClaimInspectCommandIn,
    private val completion: ClaimCompleteCommandIn,
) {
    /** 폐기할 상품도 고객에게는 환불한다. REJECTED와 모르는 등급만 뺀다. */
    @KafkaListener(topics = [Topics.WMS_RETURN_INSPECTED])
    fun returnInspected(@Header("ce_id") id: ByteArray, @Payload event: ReturnInspected) {
        val accepted = event.linesList
            .filter { it.grade == ReturnInspected.Grade.GRADE_RESTOCK || it.grade == ReturnInspected.Grade.GRADE_DISPOSE }
            .groupingBy { it.skuId }
            .fold(0) { sum, line -> sum + line.quantity }
        inspection.inspect(String(id), event.claimId, accepted)
    }

    /** claimId가 없으면 주문 취소로 생긴 환불이다. */
    @KafkaListener(topics = [Topics.PAYMENT_REFUNDED])
    fun refunded(@Header("ce_id") id: ByteArray, @Payload event: PaymentRefunded) {
        val claimId = event.claimId
        if (claimId != null) completion.complete(String(id), claimId)
    }
}
