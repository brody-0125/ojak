package commerce.claim.api.controller

import commerce.claim.domain.model.ClaimException
import commerce.claim.domain.model.ServiceUnavailableException
import commerce.support.ApiProblem
import commerce.support.CommonErrors
import org.springframework.http.ResponseEntity
import org.springframework.web.bind.annotation.ExceptionHandler
import org.springframework.web.bind.annotation.RestControllerAdvice

@RestControllerAdvice
class ClaimErrors : CommonErrors() {
    @ExceptionHandler
    fun domain(e: ClaimException): ResponseEntity<Map<String, Any>> {
        val status = when (e.kind) {
            ClaimException.Kind.INVALID -> 400
            ClaimException.Kind.NOT_FOUND -> 404
            ClaimException.Kind.CONFLICT -> 409
        }
        return ApiProblem.of(status, e.code, e.message)
    }

    @ExceptionHandler
    fun unavailable(e: ServiceUnavailableException): ResponseEntity<Map<String, Any>> =
        ApiProblem.of(503, "UPSTREAM_UNAVAILABLE", "잠시 뒤에 다시 신청해 주세요.")
}
