package commerce.wms.domain.port.inbound

import commerce.wms.domain.model.Line

/** eventId로 중복 처리를 막는다. */
interface ReturnReceiveCommandIn {
    fun receive(eventId: String, claimId: String, orderId: String, lines: List<Line>)
}
