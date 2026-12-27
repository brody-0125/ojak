package commerce.payment.api.controller

import commerce.payment.domain.port.inbound.PaymentConfirmCommandIn
import commerce.payment.domain.port.inbound.PaymentCreateCommandIn
import commerce.payment.domain.port.inbound.PaymentGetQueryIn
import commerce.support.AllowCallers
import io.swagger.v3.core.converter.ModelConverters
import io.swagger.v3.oas.models.Paths
import io.swagger.v3.oas.models.media.Content
import io.swagger.v3.oas.models.media.MediaType
import io.swagger.v3.oas.models.media.Schema
import io.swagger.v3.oas.models.responses.ApiResponse
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Test
import org.springdoc.core.configuration.SpringDocConfiguration
import org.springdoc.core.customizers.OpenApiCustomizer
import org.springdoc.core.customizers.OperationCustomizer
import org.springdoc.core.properties.SpringDocConfigProperties
import org.springdoc.webmvc.core.configuration.SpringDocWebMvcConfiguration
import org.springframework.beans.factory.annotation.Autowired
import org.springframework.boot.autoconfigure.ImportAutoConfiguration
import org.springframework.boot.webmvc.test.autoconfigure.WebMvcTest
import org.springframework.context.annotation.Bean
import org.springframework.test.context.ContextConfiguration
import org.springframework.test.context.bean.override.mockito.MockitoBean
import org.springframework.test.web.servlet.MockMvc
import org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get
import java.nio.charset.StandardCharsets
import java.nio.file.Files
import java.nio.file.Path

/** 저장소의 스펙은 컨트롤러에서 만든 것과 같아야 한다. DB와 Kafka는 필요 없다. Kafka 비밀번호가 없어도 실행되도록 none을 적는다. */
@WebMvcTest(
    properties = [
        "springdoc.api-docs.version=openapi_3_0",
        "springdoc.writer-with-order-by-keys=true",
        "springdoc.override-with-generic-response=false",
        "KAFKA_SASL_MECHANISM=none",
    ],
)
@ContextConfiguration(classes = [PaymentSpec::class, PaymentController::class, PaymentSpecTest.Rules::class])
@ImportAutoConfiguration(SpringDocConfigProperties::class, SpringDocConfiguration::class, SpringDocWebMvcConfiguration::class)
class PaymentSpecTest {
    @MockitoBean
    lateinit var paymentCreate: PaymentCreateCommandIn

    @MockitoBean
    lateinit var paymentConfirm: PaymentConfirmCommandIn

    @MockitoBean
    lateinit var paymentGet: PaymentGetQueryIn

    @Test
    fun `저장소의 스펙이 코드와 같다`(@Autowired mvc: MockMvc) {
        val made = mvc.perform(get("/v3/api-docs.yaml")).andReturn().response.getContentAsString(StandardCharsets.UTF_8)
        val file = Path.of(System.getProperty("spec.file"))
        if (System.getProperty("spec.write").toBoolean()) Files.writeString(file, made)
        assertEquals(made, Files.readString(file), "코드와 다른 스펙입니다. gradle :payment:api:test -PwriteSpec으로 다시 만드세요.")
    }

    /** 코드에서 알 수 있는 오류 응답은 적지 않아도 스펙에 넣는다. */
    class Rules {
        @Bean
        fun errors() = OperationCustomizer { operation, method ->
            val responses = operation.responses
            responses.addApiResponse("401", ApiResponse().description("인증 실패"))
            if (operation.requestBody != null) responses.addApiResponse("400", ApiResponse().description("요청 형식 오류"))
            if (method.hasMethodAnnotation(AllowCallers::class.java)) {
                responses.addApiResponse("403", ApiResponse().description("허용되지 않은 호출자"))
            }
            responses.forEach { (status, response) ->
                if (status >= "400") {
                    val problem = Schema<Any>().`$ref`("#/components/schemas/Problem")
                    response.content(Content().addMediaType("application/problem+json", MediaType().schema(problem)))
                } else {
                    response.content(Content().addMediaType("application/json", response.content.values.first()))
                }
            }
            operation
        }

        /** 공통 경로 /api/v1은 서버 주소에 적는다. */
        @Bean
        fun basePath() = OpenApiCustomizer { api ->
            val paths = Paths()
            api.paths.forEach { (path, item) -> paths.addPathItem(path.removePrefix("/api/v1"), item) }
            api.paths = paths
            ModelConverters.getInstance().read(PaymentSpec.Problem::class.java).forEach { (name, schema) ->
                api.components.addSchemas(name, schema)
            }
        }
    }
}
