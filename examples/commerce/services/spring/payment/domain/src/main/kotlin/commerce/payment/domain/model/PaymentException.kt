package commerce.payment.domain.model

class PaymentException private constructor(val kind: Kind, val code: String, message: String) : RuntimeException(message) {
    enum class Kind { NOT_FOUND, CONFLICT, RULE }

    companion object {
        fun notFound() = PaymentException(Kind.NOT_FOUND, "PAYMENT_NOT_FOUND", "결제가 없습니다.")

        fun conflict(code: String, message: String) = PaymentException(Kind.CONFLICT, code, message)

        fun rule(code: String, message: String) = PaymentException(Kind.RULE, code, message)
    }
}
