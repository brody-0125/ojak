package commerce.order.domain.model

class OrderException private constructor(val kind: Kind, val code: String, message: String) : RuntimeException(message) {
    enum class Kind { NOT_FOUND, CONFLICT, RULE }

    companion object {
        fun notFound() = OrderException(Kind.NOT_FOUND, "ORDER_NOT_FOUND", "주문이 없습니다.")

        fun conflict(code: String, message: String) = OrderException(Kind.CONFLICT, code, message)

        fun rule(code: String, message: String) = OrderException(Kind.RULE, code, message)
    }
}
