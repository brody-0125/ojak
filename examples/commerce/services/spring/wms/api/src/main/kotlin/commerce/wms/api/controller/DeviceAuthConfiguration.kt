package commerce.wms.api.controller

import commerce.support.ApiException
import commerce.wms.domain.model.DeviceSession
import commerce.wms.domain.port.inbound.SessionGetQueryIn
import org.springframework.context.annotation.Configuration
import org.springframework.core.MethodParameter
import org.springframework.web.bind.support.WebDataBinderFactory
import org.springframework.web.context.request.NativeWebRequest
import org.springframework.web.method.support.HandlerMethodArgumentResolver
import org.springframework.web.method.support.ModelAndViewContainer
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer

/** 컨트롤러가 DeviceSession 인자를 받으면 게이트웨이가 확인한 단말의 세션을 찾는다. X-Device-Id는 게이트웨이만 보낼 수 있다. */
@Configuration
class DeviceAuthConfiguration(private val sessions: SessionGetQueryIn) : WebMvcConfigurer {
    override fun addArgumentResolvers(resolvers: MutableList<HandlerMethodArgumentResolver>) {
        resolvers.add(
            object : HandlerMethodArgumentResolver {
                override fun supportsParameter(parameter: MethodParameter): Boolean =
                    parameter.parameterType == DeviceSession::class.java

                override fun resolveArgument(
                    parameter: MethodParameter,
                    container: ModelAndViewContainer?,
                    request: NativeWebRequest,
                    binders: WebDataBinderFactory?,
                ): Any {
                    val device = request.getHeader("X-Device-Id")
                    return device?.let(sessions::get) ?: throw ApiException(401, "SESSION_EXPIRED", "다시 로그인해 주세요.")
                }
            },
        )
    }
}
