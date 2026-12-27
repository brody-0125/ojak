package commerce.wms.domain.port.outbound

interface RequestRecordPort {
    /** 결품 신고처럼 스캔이 아닌 요청의 중복 확인. 처음이면 true */
    fun markFirst(requestId: String): Boolean
}
