package commerce.claim.domain.port.inbound

/** eventId는 중복 처리를 막는 기준이다. */
interface ClaimCompleteCommandIn {
    /** 환불이 끝난 신청을 마무리한다. */
    fun complete(eventId: String, claimId: String)
}
