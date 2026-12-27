package commerce.settlement.domain.port.inbound

import commerce.settlement.domain.model.Sale

/** 다른 서비스의 이벤트. eventId로 중복 처리를 막는다. */
interface SaleRecordCommandIn {
    /** sales에는 입점 셀러의 판매만 넣는다. */
    fun record(eventId: String, sales: List<Sale>)
}
