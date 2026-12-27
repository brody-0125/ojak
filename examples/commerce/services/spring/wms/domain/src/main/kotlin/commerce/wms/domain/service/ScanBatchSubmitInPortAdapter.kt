package commerce.wms.domain.service

import commerce.wms.domain.model.Scan
import commerce.wms.domain.model.ScanOutcome
import commerce.wms.domain.model.WmsException
import commerce.wms.domain.port.inbound.ScanBatchSubmitCommandIn
import commerce.wms.domain.port.outbound.ScanStorePort
import commerce.wms.domain.port.outbound.TaskStorePort
import commerce.wms.domain.port.outbound.TransactionRunPort
import commerce.wms.domain.support.ScanRecorder

class ScanBatchSubmitInPortAdapter(
    private val tasks: TaskStorePort,
    private val scans: ScanStorePort,
    private val recorder: ScanRecorder,
    private val tx: TransactionRunPort,
) : ScanBatchSubmitCommandIn {

    override fun submit(worker: String, scans: List<Scan>): List<ScanOutcome> = scans.map { offline(worker, it) }

    private fun offline(worker: String, scan: Scan): ScanOutcome = try {
        val previous = this.scans.find(scan.scanId)
        if (previous != null) {
            previous
        } else {
            val task = tasks.find(scan.taskId) ?: throw WmsException.notFound("작업")
            if (task.type.allowsOfflineScan()) recorder.record(worker, scan) else rejected(scan, "OFFLINE_NOT_ALLOWED")
        }
    } catch (e: WmsException) {
        if (e.kind != WmsException.Kind.CONFLICT) {
            rejected(scan, e.code)
        } else {
            // 작업자는 실제로 상품을 옮겼을 수 있다. 버리지 않고 관리자가 확인하도록 남긴다.
            val outcome = ScanOutcome(scan.scanId, ScanOutcome.Status.NEEDS_REVIEW, e.code, 0)
            tx.run {
                this.scans.save(worker, scan, outcome)
                outcome
            }
        }
    }

    private fun rejected(scan: Scan, code: String) = ScanOutcome(scan.scanId, ScanOutcome.Status.REJECTED, code, 0)
}
