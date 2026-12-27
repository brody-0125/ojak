package commerce.settlement.api.controller

import commerce.settlement.domain.model.SettlementException
import commerce.support.ApiProblem
import commerce.support.CommonErrors
import org.springframework.http.ResponseEntity
import org.springframework.web.bind.annotation.ExceptionHandler
import org.springframework.web.bind.annotation.RestControllerAdvice

@RestControllerAdvice
class SettlementErrors : CommonErrors() {
    @ExceptionHandler
    fun domain(e: SettlementException): ResponseEntity<Map<String, Any>> {
        val status = when (e.kind) {
            SettlementException.Kind.INVALID -> 400
            SettlementException.Kind.NOT_FOUND -> 404
            SettlementException.Kind.CONFLICT -> 409
        }
        return ApiProblem.of(status, e.code, e.message)
    }
}
