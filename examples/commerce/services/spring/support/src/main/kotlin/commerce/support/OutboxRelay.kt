package commerce.support

import commerce.support.jooq.tables.references.OUTBOX
import commerce.support.jooq.tables.references.PROCESSED_EVENT
import org.apache.kafka.clients.producer.ProducerRecord
import org.jooq.DSLContext
import org.jooq.impl.DSL
import org.springframework.kafka.core.KafkaTemplate
import org.springframework.scheduling.annotation.Scheduled
import org.springframework.transaction.support.TransactionTemplate
import java.time.OffsetDateTime
import java.util.concurrent.TimeUnit

/** outbox에 쌓인 이벤트를 순서대로 Kafka에 보낸다. */
class OutboxRelay internal constructor(
    private val db: DSLContext,
    private val tx: TransactionTemplate,
    private val kafka: KafkaTemplate<String, ByteArray>,
    private val service: String,
) {
    private class Item(
        val seq: Long,
        val eventId: String,
        val topic: String,
        val key: String,
        val payload: ByteArray,
        val createdAt: OffsetDateTime,
        val traceparent: String,
    )

    @Scheduled(fixedDelay = 200)
    fun flush() {
        tx.executeWithoutResult {
            // 인스턴스가 여럿이어도 한 곳만 보내 순서를 지킨다.
            val locked = db.select(DSL.field("pg_try_advisory_xact_lock(1)", Boolean::class.javaObjectType)).fetchSingle().value1()
            if (locked != true) return@executeWithoutResult
            val items = db.selectFrom(OUTBOX)
                .where(OUTBOX.SENT_AT.isNull)
                .orderBy(OUTBOX.SEQ)
                .limit(100)
                .fetch { row ->
                    Item(row.seq!!, row.eventId!!, row.topic!!, row.key!!, row.payload!!, row.createdAt!!, row.traceparent!!)
                }
            for (item in items) send(item)
        }
    }

    /** 발행한 이벤트는 7일 뒤에 지운다. 처리한 이벤트 번호는 토픽의 보관 기간보다 길게 두어 다시 받아도 알아본다. */
    @Scheduled(fixedDelay = 1, timeUnit = TimeUnit.HOURS)
    fun cleanUp() {
        db.deleteFrom(OUTBOX).where(OUTBOX.SENT_AT.lt(ago("7 days"))).execute()
        db.deleteFrom(PROCESSED_EVENT).where(PROCESSED_EVENT.PROCESSED_AT.lt(ago("30 days"))).execute()
    }

    private fun send(item: Item) {
        val message = ProducerRecord(item.topic, item.key, item.payload)
        val headers = mapOf(
            "ce_id" to item.eventId,
            "ce_type" to item.topic,
            "ce_source" to service,
            "ce_time" to item.createdAt.toInstant().toString(),
            "traceparent" to item.traceparent,
        )
        headers.forEach { (name, value) -> message.headers().add(name, value.toByteArray()) }
        try {
            kafka.send(message).get(10, TimeUnit.SECONDS)
        } catch (e: Exception) {
            throw IllegalStateException("이벤트 발행 실패: ${item.topic}", e)
        }
        db.update(OUTBOX).set(OUTBOX.SENT_AT, DSL.currentOffsetDateTime()).where(OUTBOX.SEQ.eq(item.seq)).execute()
    }

    private fun ago(interval: String) = DSL.field("now() - cast({0} as interval)", OffsetDateTime::class.java, DSL.value(interval))
}
