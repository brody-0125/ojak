package commerce.claim.domain.model

/** lines는 주문 상품 번호별 수량. 비어 있으면 남은 상품 전체다. */
data class CreateClaimCommand(
    val idempotencyKey: String,
    val memberId: String,
    val orderId: String,
    val type: ClaimType,
    val lines: Map<Int, Int>,
    val reason: String,
)
