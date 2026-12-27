package commerce.claim.api

import com.fasterxml.jackson.databind.DeserializationFeature
import com.fasterxml.jackson.databind.json.JsonMapper
import commerce.claim.events.generated.PaymentRefunded
import commerce.gateway.EventMessageConverter
import commerce.wms.v1.ReturnInspected
import org.apache.kafka.clients.consumer.ConsumerRecord
import org.junit.jupiter.api.Assertions.assertArrayEquals
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertThrows
import org.junit.jupiter.api.Test
import java.lang.reflect.Type

/** 생성한 Kotlin 타입과 Protobuf 타입을 공통 converter가 읽는지 확인한다. */
class EventPayloadTest {
    // Spring Boot의 ObjectMapper처럼 모르는 필드를 넘긴다.
    private val json = JsonMapper.builder().findAndAddModules().disable(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES).build()
    private val converter = EventMessageConverter { json }

    private fun payload(body: ByteArray, type: Type): Any =
        converter.toMessage(ConsumerRecord("t", 0, 0, "k", body), null, null, type).payload

    private val refunded = """{"refundId":"r1","paymentId":"p1","orderId":"o1","amount":100,
        "claimId":"c1","refundedAt":"2026-12-26T00:00:00Z","added":"모르는 필드"}"""

    @Test
    fun `JSON 이벤트를 생성한 타입으로 읽고 모르는 필드는 넘긴다`() {
        val event = payload(refunded.toByteArray(), PaymentRefunded::class.java) as PaymentRefunded
        assertEquals("c1", event.claimId)
    }

    @Test
    fun `Protobuf 이벤트를 읽고 ByteArray는 원문을 넘긴다`() {
        val body = ReturnInspected.newBuilder().setClaimId("c1").build().toByteArray()
        assertEquals("c1", (payload(body, ReturnInspected::class.java) as ReturnInspected).claimId)
        assertArrayEquals(body, payload(body, ByteArray::class.java) as ByteArray)
    }
}
