package commerce.wms.domain.port.inbound

import commerce.wms.domain.model.Scan
import commerce.wms.domain.model.ScanOutcome

/** 같은 scanId는 한 번만 반영하고 처음 결과를 돌려준다. */
interface TaskScanCommandIn {
    fun scan(worker: String, scan: Scan): ScanOutcome
}
