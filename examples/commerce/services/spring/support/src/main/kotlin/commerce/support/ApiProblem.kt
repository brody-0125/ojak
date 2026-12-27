package commerce.support

import org.springframework.http.MediaType
import org.springframework.http.ResponseEntity

/** RFC 9457 형식에 업무 오류 code를 더한 응답 */
object ApiProblem {
    fun of(status: Int, code: String, detail: String?): ResponseEntity<Map<String, Any>> {
        val body = linkedMapOf<String, Any>("type" to "about:blank", "title" to code, "status" to status, "code" to code)
        detail?.let { body["detail"] = it }
        return ResponseEntity.status(status).contentType(MediaType.APPLICATION_PROBLEM_JSON).body(body)
    }
}
