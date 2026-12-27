package commerce.settlement.domain.model

class SettlementException private constructor(val kind: Kind, val code: String, message: String) : RuntimeException(message) {
    enum class Kind { INVALID, NOT_FOUND, CONFLICT }

    companion object {
        fun invalid(message: String) = SettlementException(Kind.INVALID, "INVALID_REQUEST", message)

        fun notFound() = SettlementException(Kind.NOT_FOUND, "STATEMENT_NOT_FOUND", "정산서가 없습니다.")

        fun conflict(code: String, message: String) = SettlementException(Kind.CONFLICT, code, message)
    }
}
