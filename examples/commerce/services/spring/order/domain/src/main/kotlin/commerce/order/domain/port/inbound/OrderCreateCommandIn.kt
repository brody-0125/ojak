package commerce.order.domain.port.inbound

import commerce.order.domain.model.CreateOrderCommand
import commerce.order.domain.model.Order

interface OrderCreateCommandIn {
    /** 같은 회원이 같은 idempotencyKey로 다시 부르면 기존 주문을 돌려준다. 주문 내용이 다르면 거절한다. */
    fun create(command: CreateOrderCommand): Order
}
