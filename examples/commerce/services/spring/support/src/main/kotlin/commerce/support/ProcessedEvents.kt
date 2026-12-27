package commerce.support

import commerce.support.jooq.tables.references.PROCESSED_EVENT
import org.jooq.DSLContext

class ProcessedEvents internal constructor(private val db: DSLContext) {
    /** 처음 보는 이벤트면 true. 업무 처리와 같은 트랜잭션에서 부른다. */
    fun markFirst(eventId: String): Boolean =
        db.insertInto(PROCESSED_EVENT)
            .set(PROCESSED_EVENT.EVENT_ID, eventId)
            .onConflictDoNothing()
            .execute() == 1
}
