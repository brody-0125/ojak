package commerce.support

import org.slf4j.LoggerFactory
import org.springframework.http.HttpStatus
import org.springframework.http.MediaType
import org.springframework.http.ResponseEntity
import org.springframework.http.converter.HttpMessageNotReadableException
import org.springframework.web.ErrorResponse
import org.springframework.web.bind.MethodArgumentNotValidException
import org.springframework.web.bind.ServletRequestBindingException
import org.springframework.web.bind.annotation.ExceptionHandler
import org.springframework.web.method.annotation.MethodArgumentTypeMismatchException
import org.springframework.web.servlet.resource.NoResourceFoundException

/** 각 서비스의 오류 처리기가 상속한다. */
abstract class CommonErrors {
    @ExceptionHandler
    fun api(e: ApiException): ResponseEntity<Map<String, Any>> = ApiProblem.of(e.status, e.code, e.message)

    @ExceptionHandler(
        HttpMessageNotReadableException::class,
        MethodArgumentNotValidException::class,
        ServletRequestBindingException::class,
        MethodArgumentTypeMismatchException::class,
    )
    fun invalid(e: Exception): ResponseEntity<Map<String, Any>> = ApiProblem.of(400, "INVALID_REQUEST", e.message)

    @ExceptionHandler
    fun noPath(e: NoResourceFoundException): ResponseEntity<Map<String, Any>> = ApiProblem.of(404, "NOT_FOUND", "없는 경로입니다.")

    @ExceptionHandler
    fun unexpected(e: Exception): ResponseEntity<Map<String, Any>> {
        // 지원하지 않는 메서드나 본문 형식처럼 Spring이 상태 코드를 정한 요청 오류
        if (e is ErrorResponse && e.statusCode.is4xxClientError) {
            val status = HttpStatus.valueOf(e.statusCode.value())
            return ResponseEntity.status(status)
                .headers(e.headers)
                .contentType(MediaType.APPLICATION_PROBLEM_JSON)
                .body(ApiProblem.of(status.value(), status.name, "처리할 수 없는 요청입니다.").body)
        }
        LoggerFactory.getLogger(javaClass).error("요청 처리 실패", e)
        return ApiProblem.of(500, "INTERNAL", "처리하지 못했습니다.")
    }
}
