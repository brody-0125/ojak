package commerce.payment.infrastructure.client.pg

import commerce.payment.domain.model.PaymentException
import commerce.payment.domain.model.PgTransaction
import commerce.payment.domain.model.PgUnavailableException
import commerce.payment.domain.port.outbound.PgCallPort
import java.net.http.HttpClient
import java.time.Duration
import java.time.Instant
import org.springframework.beans.factory.annotation.Value
import org.springframework.http.client.JdkClientHttpRequestFactory
import org.springframework.stereotype.Component
import org.springframework.web.client.HttpClientErrorException
import org.springframework.web.client.RestClient
import org.springframework.web.client.RestClientException

/** 외부 PG 연동. 예시에서는 mocks의 PG 모의 서버를 부른다. */
@Component
class PgCallOutPortAdapter(builder: RestClient.Builder, @Value("\${clients.pg}") url: String) : PgCallPort {
    private data class Approval(val transactionId: String)

    private data class Transactions(val items: List<PgTransaction>)

    private val http: RestClient

    init {
        val client = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(2)).build()
        val factory = JdkClientHttpRequestFactory(client)
        factory.setReadTimeout(Duration.ofSeconds(8)) // 부르는 쪽이 10초까지 기다리므로 그 전에 끝낸다.
        http = builder.baseUrl(url).requestFactory(factory).build()
    }

    override fun approve(approvalId: String, amount: Long, pgToken: String): String = try {
        call {
            http.post()
                .uri("/approve")
                .header("Idempotency-Key", approvalId)
                .body(mapOf("amount" to amount, "pgToken" to pgToken))
                .retrieve()
                .body(Approval::class.java)!!
        }.transactionId
    } catch (e: HttpClientErrorException) {
        throw PaymentException.rule("PAYMENT_DECLINED", "카드사가 결제를 거절했습니다.")
    }

    override fun findApproved(approvalId: String): String? = try {
        call { http.get().uri("/approvals/{id}", approvalId).retrieve().body(Approval::class.java)!! }.transactionId
    } catch (e: HttpClientErrorException.NotFound) {
        null
    } catch (e: HttpClientErrorException) {
        throw PgUnavailableException("PG 조회 실패", e)
    }

    /** 환불은 돈을 돌려주는 일이므로 PG가 거절해도 포기하지 않고 다시 보낸다. */
    override fun refund(requestId: String, transactionId: String, amount: Long) {
        try {
            call {
                http.post()
                    .uri("/refund")
                    .header("Idempotency-Key", requestId)
                    .body(mapOf("transactionId" to transactionId, "amount" to amount))
                    .retrieve()
                    .toBodilessEntity()
            }
        } catch (e: HttpClientErrorException) {
            throw PgUnavailableException("PG 환불 거절", e)
        }
    }

    override fun transactionsSince(from: Instant): List<PgTransaction> =
        call { http.get().uri("/transactions?from={from}", from).retrieve().body(Transactions::class.java)!! }.items

    /** 4xx는 PG가 거절한 것이고, 429, 5xx와 통신 실패는 결과를 알 수 없는 것이다. */
    private fun <T> call(request: () -> T): T = try {
        request()
    } catch (e: HttpClientErrorException.TooManyRequests) {
        throw PgUnavailableException("PG 호출 한도 초과", e)
    } catch (e: HttpClientErrorException) {
        throw e
    } catch (e: RestClientException) {
        throw PgUnavailableException("PG 응답 없음", e)
    }
}
