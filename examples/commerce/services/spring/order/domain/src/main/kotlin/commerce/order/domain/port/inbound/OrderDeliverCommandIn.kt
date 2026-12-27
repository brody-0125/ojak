package commerce.order.domain.port.inbound

import java.time.Instant

/** 다른 서비스의 이벤트를 반영한다. eventId로 중복 처리를 막는다. */
interface OrderDeliverCommandIn {
    fun deliver(eventId: String, orderId: String, trackingNumber: String, at: Instant)
}
