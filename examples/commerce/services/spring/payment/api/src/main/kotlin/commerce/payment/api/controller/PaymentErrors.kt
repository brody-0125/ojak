package commerce.payment.api.controller

import commerce.payment.domain.model.PaymentException
import commerce.support.ApiProblem
import commerce.support.CommonErrors
import org.springframework.http.ResponseEntity
import org.springframework.web.bind.annotation.ExceptionHandler
import org.springframework.web.bind.annotation.RestControllerAdvice

@RestControllerAdvice
class PaymentErrors : CommonErrors() {
    @ExceptionHandler
    fun domain(e: PaymentException): ResponseEntity<Map<String, Any>> {
        val status = when (e.kind) {
            PaymentException.Kind.NOT_FOUND -> 404
            PaymentException.Kind.CONFLICT -> 409
            PaymentException.Kind.RULE -> 422
        }
        return ApiProblem.of(status, e.code, e.message)
    }
}
