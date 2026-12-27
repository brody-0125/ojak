package commerce.wms.domain.port.outbound

import commerce.wms.domain.model.Scan
import commerce.wms.domain.model.ScanOutcome

interface ScanStorePort {
    fun find(scanId: String): ScanOutcome?

    fun save(worker: String, scan: Scan, outcome: ScanOutcome)
}
