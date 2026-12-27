package commerce.wms.domain.port.inbound

import commerce.wms.domain.model.Scan
import commerce.wms.domain.model.ScanOutcome

/** 오프라인에서 모은 스캔을 순서대로 반영한다. 배정이 끝난 작업의 스캔은 관리자 확인 대상으로 남긴다. */
interface ScanBatchSubmitCommandIn {
    fun submit(worker: String, scans: List<Scan>): List<ScanOutcome>
}
