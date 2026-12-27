package commerce.settlement.domain.port.outbound

interface EventRecordPort {
    /** 처음 보는 이벤트면 true */
    fun markFirst(eventId: String): Boolean
}
