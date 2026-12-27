package commerce.settlement.api

import com.fasterxml.jackson.databind.DeserializationFeature
import com.fasterxml.jackson.databind.json.JsonMapper
import com.fasterxml.jackson.module.kotlin.kotlinModule
import commerce.gateway.EventMessageConverter
import commerce.settlement.events.generated.OrderCompleted
import org.apache.kafka.clients.consumer.ConsumerRecord
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertThrows
import org.junit.jupiter.api.Test

/** 객체로 받을 때도 생성한 Kotlin 타입의 필수 필드 검사가 되는지 확인한다. */
class EventPayloadTest {
    private val json = JsonMapper.builder()
        .findAndAddModules()
        .addModule(kotlinModule())
        .disable(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES)
        .build()
    private val converter = EventMessageConverter { json }

    private fun read(body: String): Any = converter
        .toMessage(ConsumerRecord("t", 0, 0, "k", body.toByteArray()), null, null, OrderCompleted::class.java)
        .payload

    private val completed =
        """{"orderId":"o1","memberId":"m1","paidAmount":100,"completedAt":"2026-12-26T00:00:00Z","lines":[],"added":1}"""

    @Test
    fun `모르는 필드는 넘기고 필수 필드가 없으면 실패한다`() {
        assertEquals("o1", (read(completed) as OrderCompleted).orderId)
        assertThrows(IllegalStateException::class.java) { read(completed.replace("\"orderId\":\"o1\",", "")) }
    }

    @Test
    fun `필수 숫자가 없거나 null이면 0으로 읽지 않고 실패한다`() {
        val line = """{"orderLineId":1,"sellerId":"s1","skuId":"k1","quantity":1,"unitPrice":100,"discount":0,"sellerDiscount":0}"""
        val withLine = completed.replace("\"lines\":[]", "\"lines\":[$line]")
        assertEquals(100, (read(withLine) as OrderCompleted).lines.single().unitPrice)
        for (broken in listOf("", "\"unitPrice\":null,")) {
            assertThrows(IllegalStateException::class.java) { read(withLine.replace("\"unitPrice\":100,", broken)) }
        }
    }
}
