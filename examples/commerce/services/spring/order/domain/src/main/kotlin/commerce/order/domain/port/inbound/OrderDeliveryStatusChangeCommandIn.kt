package commerce.order.domain.port.inbound

/** 다른 서비스의 이벤트를 반영한다. eventId로 중복 처리를 막는다. */
interface OrderDeliveryStatusChangeCommandIn {
    fun change(eventId: String, orderId: String, status: String)
}
