package commerce.wms.domain.model

class WmsException private constructor(val kind: Kind, val code: String, message: String) : RuntimeException(message) {
    enum class Kind { NOT_FOUND, CONFLICT, RULE }

    companion object {
        fun notFound(what: String) = WmsException(Kind.NOT_FOUND, "NOT_FOUND", "${what}을(를) 찾지 못했습니다.")

        fun conflict(code: String, message: String) = WmsException(Kind.CONFLICT, code, message)

        fun rule(code: String, message: String) = WmsException(Kind.RULE, code, message)
    }
}
