package commerce.claim.domain.port.inbound

/** eventId는 중복 처리를 막는 기준이다. */
interface ClaimInspectCommandIn {
    /** accepted는 상품별로 반품을 인정한 수량이다. */
    fun inspect(eventId: String, claimId: String, accepted: Map<String, Int>)
}
