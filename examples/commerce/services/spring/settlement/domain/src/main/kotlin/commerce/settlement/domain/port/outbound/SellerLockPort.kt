package commerce.settlement.domain.port.outbound

interface SellerLockPort {
    /** 셀러 한 곳의 수수료율 등록과 정산을 차례로 처리하도록 트랜잭션이 끝날 때까지 잠근다. */
    fun lock(sellerId: String)
}
