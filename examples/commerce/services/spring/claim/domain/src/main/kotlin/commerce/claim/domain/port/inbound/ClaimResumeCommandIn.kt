package commerce.claim.domain.port.inbound

interface ClaimResumeCommandIn {
    /** 끝내지 못한 취소를 이어서 처리한다. */
    fun resume()
}
