package commerce.claim.domain.model

/** accepted는 검수에서 반품으로 인정한 수량. 검수 전에는 0이다. */
data class ClaimLine(val orderLineId: Int, val skuId: String, val quantity: Int, val accepted: Int)
