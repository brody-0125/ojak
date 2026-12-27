package commerce.wms.infrastructure.adapter

import com.fasterxml.jackson.annotation.JsonProperty
import commerce.support.ApiException
import commerce.wms.domain.model.DeviceToken
import commerce.wms.domain.port.outbound.DeviceTokenIssuePort
import java.time.Duration
import java.time.Instant
import org.springframework.beans.factory.annotation.Value
import org.springframework.http.MediaType
import org.springframework.http.client.SimpleClientHttpRequestFactory
import org.springframework.stereotype.Component
import org.springframework.util.LinkedMultiValueMap
import org.springframework.web.client.HttpClientErrorException
import org.springframework.web.client.HttpServerErrorException
import org.springframework.web.client.ResourceAccessException
import org.springframework.web.client.RestClient

/** 단말은 인증 서버에 클라이언트로 등록되어 있다. 단말의 키로 OAuth client credentials 토큰을 받는다. */
@Component
class DeviceTokenIssueOutPortAdapter(
    builder: RestClient.Builder,
    @Value("\${auth.token-url}") url: String,
) : DeviceTokenIssuePort {
    private val http = builder.clone().baseUrl(url).requestFactory(
        SimpleClientHttpRequestFactory().apply {
            setConnectTimeout(TIMEOUT)
            setReadTimeout(TIMEOUT)
        },
    ).build()

    override fun issue(deviceId: String, deviceKey: String): DeviceToken? {
        val form = LinkedMultiValueMap<String, String>().apply {
            add("grant_type", "client_credentials")
            add("client_id", deviceId)
            add("client_secret", deviceKey)
        }
        return try {
            val reply = http.post().contentType(MediaType.APPLICATION_FORM_URLENCODED).body(form).retrieve().body(TokenReply::class.java)!!
            DeviceToken(reply.accessToken, Instant.now().plusSeconds(reply.expiresIn))
        } catch (e: HttpClientErrorException) {
            // 모르는 단말과 틀린 키는 400이나 401로 온다. 그 밖의 오류는 단말의 잘못이 아니다.
            when (e.statusCode.value()) {
                400, 401 -> null
                429 -> throw unavailable()
                else -> throw e
            }
        } catch (e: HttpServerErrorException) {
            throw unavailable()
        } catch (e: ResourceAccessException) {
            // 연결 실패와 시간 초과
            throw unavailable()
        }
    }

    // 단말은 5xx를 받으면 잠시 뒤에 다시 시도할 수 있다.
    private fun unavailable() = ApiException(503, "AUTH_UNAVAILABLE", "인증 서버에 연결하지 못했습니다.")

    private data class TokenReply(
        @JsonProperty("access_token") val accessToken: String,
        @JsonProperty("expires_in") val expiresIn: Long,
    )

    private companion object {
        val TIMEOUT: Duration = Duration.ofSeconds(3)
    }
}
