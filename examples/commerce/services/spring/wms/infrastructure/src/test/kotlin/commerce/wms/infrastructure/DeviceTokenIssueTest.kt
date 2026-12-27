package commerce.wms.infrastructure

import com.sun.net.httpserver.HttpServer
import commerce.support.ApiException
import commerce.wms.infrastructure.adapter.DeviceTokenIssueOutPortAdapter
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertNull
import org.junit.jupiter.api.Assertions.assertThrows
import org.junit.jupiter.api.Test
import org.springframework.web.client.RestClient
import java.net.InetSocketAddress

/** 단말 로그인에서 인증 서버의 실패를 단말의 잘못과 구분한다. */
class DeviceTokenIssueTest {
    private fun <T> withTokenServer(status: Int, body: String = "{}", call: (DeviceTokenIssueOutPortAdapter) -> T): T {
        val server = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0)
        server.createContext("/") { exchange ->
            exchange.requestBody.readBytes()
            val bytes = body.toByteArray()
            exchange.responseHeaders.add("Content-Type", "application/json")
            exchange.sendResponseHeaders(status, bytes.size.toLong())
            exchange.responseBody.use { it.write(bytes) }
        }
        server.start()
        try {
            return call(adapter(server.address.port))
        } finally {
            server.stop(0)
        }
    }

    private fun adapter(port: Int) = DeviceTokenIssueOutPortAdapter(RestClient.builder(), "http://127.0.0.1:$port/token")

    private fun assertUnavailable(adapter: DeviceTokenIssueOutPortAdapter) {
        val error = assertThrows(ApiException::class.java) { adapter.issue("pda-07", "key") }
        assertEquals(503, error.status)
        assertEquals("AUTH_UNAVAILABLE", error.code)
    }

    @Test
    fun `issues a token`() {
        val token = withTokenServer(200, """{"access_token":"t","expires_in":60}""") { it.issue("pda-07", "key") }
        assertEquals("t", token?.value)
    }

    @Test
    fun `returns nothing for an unknown device or a wrong key`() {
        for (status in listOf(400, 401)) {
            assertNull(withTokenServer(status) { it.issue("pda-07", "key") })
        }
    }

    @Test
    fun `answers 503 when the authentication server fails or limits requests`() {
        for (status in listOf(429, 500, 502, 503)) {
            withTokenServer(status) { assertUnavailable(it) }
        }
    }

    @Test
    fun `answers 503 when the authentication server is not reachable`() {
        // 닫은 서버의 포트로 보낸다.
        val port = java.net.ServerSocket(0).use { it.localPort }
        assertUnavailable(adapter(port))
    }
}
