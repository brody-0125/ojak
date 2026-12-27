package commerce.payment.infrastructure.repository

import commerce.payment.domain.port.outbound.MismatchReportPort
import commerce.payment.infrastructure.jooq.tables.references.PG_MISMATCH
import org.jooq.DSLContext
import org.slf4j.LoggerFactory
import org.springframework.stereotype.Repository

@Repository
class MismatchReportOutPortAdapter(private val db: DSLContext) : MismatchReportPort {
    override fun report(pgTransactionId: String, detail: String) {
        val added = db.insertInto(PG_MISMATCH)
            .set(PG_MISMATCH.PG_TRANSACTION_ID, pgTransactionId)
            .set(PG_MISMATCH.DETAIL, detail)
            .onConflictDoNothing()
            .execute()
        if (added == 1) LoggerFactory.getLogger(javaClass).error("PG와 거래가 다름: {} {}", pgTransactionId, detail)
    }
}
