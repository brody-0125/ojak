package commerce.order.infrastructure

import com.sun.net.httpserver.HttpServer
import commerce.gateway.ServiceHttp
import commerce.order.infrastructure.client.promotion.generated.CallPolicies
import commerce.order.infrastructure.client.promotion.generated.apis.PromotionApi
import commerce.order.infrastructure.client.promotion.generated.models.QuoteCouponResult
import commerce.order.infrastructure.client.promotion.generated.models.QuoteRequest
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertThrows
import org.junit.jupiter.api.Test
import org.springframework.web.client.RestClient
import org.springframework.web.client.RestClientException
import java.net.InetSocketAddress

/** 생성한 Kotlin 클라이언트가 빠진 숫자를 0으로 읽지 않는지, 모르는 enum 값을 읽는지 확인한다. */
class ClientResponseTest {
    // 생성한 클라이언트의 요청은 PolicyInterceptor가 직접 보내므로 실제 서버를 띄운다.
    private fun <T> quote(body: String, call: (PromotionApi) -> T): T {
        val server = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0)
        server.createContext("/") { exchange ->
            val bytes = body.toByteArray()
            exchange.responseHeaders.add("Content-Type", "application/json")
            exchange.sendResponseHeaders(200, bytes.size.toLong())
            exchange.responseBody.use { it.write(bytes) }
        }
        server.start()
        try {
            val url = "http://127.0.0.1:${server.address.port}"
            return call(PromotionApi(ServiceHttp.client(RestClient.builder().baseUrl(url), "order", url, CallPolicies.ALL)))
        } finally {
            server.stop(0)
        }
    }

    private val request = QuoteRequest(lines = emptyList())
    private val body = """{"items":100,"discount":0,"shippingFee":0,"coupons":[{"couponId":"c1","result":"NEW_VALUE"}]}"""

    @Test
    fun `모르는 enum 값은 unknown으로 읽는다`() {
        val result = quote(body) { it.quote(request) }.coupons!!.single().result
        assertEquals(QuoteCouponResult.Result.unknown_default_open_api, result)
    }

    @Test
    fun `필수 숫자가 없거나 null이면 실패한다`() {
        for (broken in listOf(body.replace("\"items\":100,", ""), body.replace("\"items\":100", "\"items\":null"))) {
            assertThrows(RestClientException::class.java) { quote(broken) { it.quote(request) } }
        }
    }
}
