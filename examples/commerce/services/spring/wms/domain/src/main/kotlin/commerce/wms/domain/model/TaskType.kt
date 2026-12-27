package commerce.wms.domain.model

enum class TaskType {
    RECEIVE, PUTAWAY, PICK, PACK, COUNT, RETURN_INSPECT;

    /** 오프라인에서 모아 보낸 스캔을 받는 작업 */
    fun allowsOfflineScan(): Boolean = this == PUTAWAY || this == PICK || this == COUNT
}
