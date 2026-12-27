package commerce.order.api

import com.fasterxml.jackson.databind.json.JsonMapper
import com.fasterxml.jackson.module.kotlin.kotlinModule
import commerce.gateway.EventJson
import commerce.order.events.generated.ShippingStatusChanged
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Test

/** 이벤트의 모르는 enum 값은 생성한 타입의 unknown 값으로 읽는다. */
class EventPayloadTest {
    private val json = JsonMapper.builder().findAndAddModules().addModule(kotlinModule()).build()

    @Test
    fun `모르는 enum 값은 unknown으로 읽는다`() {
        val event = EventJson.read(json, """{"orderId":"o1","status":"NEW_VALUE"}""".toByteArray(), ShippingStatusChanged::class.java)
        assertEquals(ShippingStatusChanged.Status.unknown_default_open_api, event.status)
    }
}
