package commerce.claim.domain.port.outbound

import commerce.claim.domain.model.OrderSnapshot

interface OrderLoadPort {
    fun find(orderId: String): OrderSnapshot?
}
