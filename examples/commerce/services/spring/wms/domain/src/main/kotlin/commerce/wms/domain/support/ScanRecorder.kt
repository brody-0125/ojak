package commerce.wms.domain.support

import commerce.wms.domain.model.Scan
import commerce.wms.domain.model.ScanOutcome
import commerce.wms.domain.model.Task
import commerce.wms.domain.model.TaskType
import commerce.wms.domain.model.WmsException
import commerce.wms.domain.port.outbound.ScanStorePort
import commerce.wms.domain.port.outbound.StockStorePort
import commerce.wms.domain.port.outbound.TaskStorePort
import commerce.wms.domain.port.outbound.TransactionRunPort
import commerce.wms.domain.support.lockOrThrow
import commerce.wms.domain.support.lockOrThrow
import java.time.Instant

/** 스캔 하나를 반영한다. 교착을 피하려고 잠금은 항상 작업, 출고, 재고 순서로 잡는다. */
class ScanRecorder(
    private val tasks: TaskStorePort,
    private val stocks: StockStorePort,
    private val scans: ScanStorePort,
    private val tx: TransactionRunPort,
) {
    fun record(worker: String, scan: Scan): ScanOutcome = tx.run {
        // 작업을 먼저 잠가야 같은 스캔이 동시에 와도 하나만 반영된다.
        val task = tasks.lockOrThrow(scan.taskId)
        val previous = scans.find(scan.scanId)
        if (previous != null) return@run replay(previous)
        val next = apply(worker, task, scan)
        val remaining = next.line(scan.locationBarcode, scan.skuBarcode).remaining()
        val outcome = ScanOutcome(scan.scanId, ScanOutcome.Status.ACCEPTED, null, remaining)
        scans.save(worker, scan, outcome)
        outcome
    }

    private fun replay(outcome: ScanOutcome): ScanOutcome {
        if (outcome.status == ScanOutcome.Status.NEEDS_REVIEW) {
            throw WmsException.conflict(outcome.code!!, "관리자 확인을 기다리는 스캔입니다.")
        }
        return outcome
    }

    private fun apply(worker: String, task: Task, scan: Scan): Task {
        val now = Instant.now()
        task.requireAssignedTo(worker, now)
        if (task.type == TaskType.RETURN_INSPECT) {
            throw WmsException.rule("INSPECTION_REQUIRED", "반품은 등급과 함께 검수로 기록합니다.")
        }
        val next = task.scan(scan.locationBarcode, scan.skuBarcode, scan.quantity, now)
        if (task.type == TaskType.PICK) {
            val skuId = task.line(scan.locationBarcode, scan.skuBarcode).skuId
            if (stocks.lock(scan.locationBarcode, skuId) < scan.quantity) {
                throw WmsException.rule("OUT_OF_STOCK", "이 위치의 재고가 부족합니다.")
            }
            stocks.add(scan.locationBarcode, skuId, -scan.quantity)
        }
        tasks.update(next)
        return next
    }
}
