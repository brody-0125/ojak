package commerce.order.domain.port.inbound

/** 다른 서비스의 이벤트를 반영한다. eventId로 중복 처리를 막는다. */
interface OrderPrepareCommandIn {
    fun prepare(eventId: String, orderId: String)
}
