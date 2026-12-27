package commerce.claim.domain.model

/** request는 신청을 만든 요청의 내용이다. */
data class StoredClaim(val claim: Claim, val request: String)
