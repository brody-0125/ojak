package commerce.payment.api.controller

import io.swagger.v3.oas.annotations.OpenAPIDefinition
import io.swagger.v3.oas.annotations.enums.SecuritySchemeIn
import io.swagger.v3.oas.annotations.enums.SecuritySchemeType
import io.swagger.v3.oas.annotations.info.Contact
import io.swagger.v3.oas.annotations.info.Info
import io.swagger.v3.oas.annotations.media.Schema
import io.swagger.v3.oas.annotations.security.SecurityRequirement
import io.swagger.v3.oas.annotations.security.SecurityScheme
import io.swagger.v3.oas.annotations.servers.Server

/** 스펙 전체에 적용되는 내용. 호출자 제한 같은 확장 필드는 specs/openapi/payment.overlay.yaml에 적는다. */
@OpenAPIDefinition(
    info = Info(title = "결제 API", version = "1.0.0", contact = Contact(name = "결제팀")),
    servers = [Server(url = "http://localhost:8083/api/v1")],
    security = [SecurityRequirement(name = "serviceKey")],
)
@SecurityScheme(
    name = "serviceKey",
    type = SecuritySchemeType.APIKEY,
    `in` = SecuritySchemeIn.HEADER,
    paramName = "X-Service-Key",
    description = "서비스별 자격 증명",
)
object PaymentSpec {
    /** 오류 응답의 모양. 실제 본문은 ApiProblem이 만든다. */
    @Schema(
        name = "Problem",
        requiredProperties = ["type", "title", "status", "code", "detail"],
        example = "{\"type\":\"about:blank\",\"title\":\"PAYMENT_CLOSED\",\"status\":409,\"code\":\"PAYMENT_CLOSED\",\"detail\":\"이미 끝난 결제입니다.\"}",
    )
    data class Problem(
        val type: String?,
        val title: String?,
        @field:Schema(minimum = "0") val status: Int,
        val code: String?,
        val detail: String?,
    )
}
