package commerce.support

import jakarta.servlet.http.HttpServletRequest
import jakarta.servlet.http.HttpServletResponse
import org.springframework.web.method.HandlerMethod
import org.springframework.web.servlet.HandlerInterceptor

/** 서비스별 자격 증명을 확인한다. 개발용 키는 temp-서비스-key 형식이다. */
internal class ServiceAuthInterceptor : HandlerInterceptor {
    override fun preHandle(request: HttpServletRequest, response: HttpServletResponse, handler: Any): Boolean {
        if (handler !is HandlerMethod) return true
        val key = request.getHeader("X-Service-Key")
        if (key == null || !KEY.matches(key)) throw ApiException(401, "UNAUTHENTICATED", "서비스 자격 증명이 필요합니다.")
        val caller = key.substring(5, key.length - 4)
        val allowed = handler.getMethodAnnotation(AllowCallers::class.java) ?: handler.beanType.getAnnotation(AllowCallers::class.java)
        if (allowed != null && caller !in allowed.value) {
            throw ApiException(403, "CALLER_NOT_ALLOWED", "$caller 서비스는 승인된 호출자가 아닙니다.")
        }
        return true
    }

    private companion object {
        val KEY = Regex("temp-.+-key")
    }
}
