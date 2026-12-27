package commerce.wms.domain.port.inbound

/** 피킹을 시작했으면 409. 출고 요청보다 먼저 왔으면 취소를 기록해 둔다. */
interface OutboundCancelCommandIn {
    fun cancelByOrder(orderId: String)
}
