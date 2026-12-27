package commerce.order.domain.port.outbound

import commerce.order.domain.model.CancelReason
import commerce.order.domain.model.Order

/** 주문 변경과 같은 트랜잭션에서 부른다. */
interface OrderEventPublishPort {
    fun confirmed(order: Order)

    /** 전체 취소와 부분 취소를 모두 알린다. 이번에 취소한 수량과 금액은 before와 after의 차이다. */
    fun cancelled(before: Order, after: Order, reason: CancelReason)

    fun completed(order: Order)
}
