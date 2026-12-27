package commerce.support

import commerce.support.jooq.tables.references.OUTBOX
import io.micrometer.tracing.Tracer
import org.jooq.DSLContext
import java.util.UUID

/** 업무 데이터와 같은 트랜잭션에서 이벤트를 저장한다. */
class Outbox internal constructor(private val db: DSLContext, private val tracer: Tracer) {
    fun append(topic: String, key: String, payload: ByteArray) {
        db.insertInto(OUTBOX)
            .set(OUTBOX.EVENT_ID, UUID.randomUUID().toString())
            .set(OUTBOX.TOPIC, topic)
            .set(OUTBOX.KEY, key)
            .set(OUTBOX.PAYLOAD, payload)
            .set(OUTBOX.TRACEPARENT, traceparent())
            .execute()
    }

    /** 발행은 나중에 다른 스레드가 하므로 이벤트를 만든 요청의 추적 정보를 함께 저장한다. 예약 작업처럼 요청이 없으면 새로 시작한다. */
    private fun traceparent(): String {
        val current = tracer.currentSpan()
        val span = current ?: tracer.nextSpan().start()
        try {
            val context = span.context()
            return "00-${context.traceId()}-${context.spanId()}-${if (context.sampled() == true) "01" else "00"}"
        } finally {
            if (current == null) span.end()
        }
    }
}
