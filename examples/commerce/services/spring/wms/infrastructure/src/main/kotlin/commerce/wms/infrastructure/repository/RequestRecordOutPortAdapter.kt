package commerce.wms.infrastructure.repository

import commerce.wms.domain.port.outbound.RequestRecordPort
import commerce.wms.infrastructure.jooq.tables.references.REQUEST_LOG
import org.jooq.DSLContext
import org.springframework.stereotype.Repository

@Repository
class RequestRecordOutPortAdapter(private val db: DSLContext) : RequestRecordPort {
    override fun markFirst(requestId: String): Boolean =
        db.insertInto(REQUEST_LOG).set(REQUEST_LOG.REQUEST_ID, requestId).onConflictDoNothing().execute() == 1
}
