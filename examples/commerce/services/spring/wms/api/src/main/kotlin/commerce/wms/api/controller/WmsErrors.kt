package commerce.wms.api.controller

import commerce.support.ApiProblem
import commerce.support.CommonErrors
import commerce.wms.domain.model.WmsException
import org.springframework.http.ResponseEntity
import org.springframework.web.bind.annotation.ExceptionHandler
import org.springframework.web.bind.annotation.RestControllerAdvice

@RestControllerAdvice
class WmsErrors : CommonErrors() {
    @ExceptionHandler
    fun domain(e: WmsException): ResponseEntity<Map<String, Any>> {
        val status = when (e.kind) {
            WmsException.Kind.NOT_FOUND -> 404
            WmsException.Kind.CONFLICT -> 409
            WmsException.Kind.RULE -> if (e.code == "DEVICE_REJECTED") 401 else 422
        }
        return ApiProblem.of(status, e.code, e.message)
    }
}
