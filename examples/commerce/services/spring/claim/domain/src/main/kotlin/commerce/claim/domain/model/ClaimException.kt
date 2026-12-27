package commerce.claim.domain.model

class ClaimException private constructor(val kind: Kind, val code: String, message: String) : RuntimeException(message) {
    enum class Kind { INVALID, NOT_FOUND, CONFLICT }

    companion object {
        fun invalid(message: String) = ClaimException(Kind.INVALID, "INVALID_REQUEST", message)

        fun notFound() = ClaimException(Kind.NOT_FOUND, "CLAIM_NOT_FOUND", "신청이 없습니다.")

        fun conflict(code: String, message: String) = ClaimException(Kind.CONFLICT, code, message)
    }
}
