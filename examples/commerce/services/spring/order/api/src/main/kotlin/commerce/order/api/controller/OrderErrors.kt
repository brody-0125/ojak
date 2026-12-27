package commerce.order.api.controller

import commerce.order.domain.model.OrderException
import commerce.support.ApiProblem
import commerce.support.CommonErrors
import org.springframework.http.ResponseEntity
import org.springframework.web.bind.annotation.ExceptionHandler
import org.springframework.web.bind.annotation.RestControllerAdvice

@RestControllerAdvice
class OrderErrors : CommonErrors() {
    @ExceptionHandler
    fun domain(e: OrderException): ResponseEntity<Map<String, Any>> {
        val status = when (e.kind) {
            OrderException.Kind.NOT_FOUND -> 404
            OrderException.Kind.CONFLICT -> 409
            OrderException.Kind.RULE -> 422
        }
        return ApiProblem.of(status, e.code, e.message)
    }
}
