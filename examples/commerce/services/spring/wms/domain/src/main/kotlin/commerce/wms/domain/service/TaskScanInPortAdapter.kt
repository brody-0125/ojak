package commerce.wms.domain.service

import commerce.wms.domain.model.Scan
import commerce.wms.domain.model.ScanOutcome
import commerce.wms.domain.port.inbound.TaskScanCommandIn
import commerce.wms.domain.support.ScanRecorder

class TaskScanInPortAdapter(
    private val recorder: ScanRecorder,
) : TaskScanCommandIn {
    override fun scan(worker: String, scan: Scan): ScanOutcome = recorder.record(worker, scan)
}
