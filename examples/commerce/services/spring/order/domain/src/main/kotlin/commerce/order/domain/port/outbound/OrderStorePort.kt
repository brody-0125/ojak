package commerce.order.domain.port.outbound

import commerce.order.domain.model.Order
import java.time.Instant

interface OrderStorePort {
    fun find(orderId: String): Order?

    fun lock(orderId: String): Order?

    fun findByMember(memberId: String): List<Order>

    /** request는 주문을 만든 요청의 내용이다. 같은 번호가 이미 있으면 false */
    fun insert(order: Order, request: String): Boolean

    /** 주문을 만든 요청의 내용. 이 값을 저장하기 전에 만든 주문이면 null이다. */
    fun findRequest(orderId: String): String?

    fun update(order: Order)

    fun findUnpaidExpired(now: Instant): List<String>

    fun findDeliveredBefore(time: Instant): List<String>
}
