package commerce.wms.infrastructure.repository

import commerce.wms.domain.model.Scan
import commerce.wms.domain.model.ScanOutcome
import commerce.wms.domain.port.outbound.ScanStorePort
import commerce.wms.infrastructure.jooq.tables.references.SCAN
import org.jooq.DSLContext
import org.springframework.stereotype.Repository

@Repository
class ScanStoreOutPortAdapter(private val db: DSLContext, private val json: JsonColumn) : ScanStorePort {
    override fun find(scanId: String): ScanOutcome? =
        db.selectFrom(SCAN)
            .where(SCAN.SCAN_ID.eq(scanId))
            .fetchOne { ScanOutcome(scanId, ScanOutcome.Status.valueOf(it.status!!), it.code, it.remaining!!) }

    override fun save(worker: String, scan: Scan, outcome: ScanOutcome) {
        db.insertInto(SCAN)
            .set(SCAN.SCAN_ID, scan.scanId)
            .set(SCAN.TASK_ID, scan.taskId)
            .set(SCAN.WORKER, worker)
            .set(SCAN.STATUS, outcome.status.name)
            .set(SCAN.CODE, outcome.code)
            .set(SCAN.REMAINING, outcome.remainingQuantity)
            .set(SCAN.DOC, json.write(scan))
            .onConflictDoNothing()
            .execute()
    }
}
