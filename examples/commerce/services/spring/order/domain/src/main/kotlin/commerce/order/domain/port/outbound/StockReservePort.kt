package commerce.order.domain.port.outbound

import commerce.order.domain.model.OrderLine

interface StockReservePort {
    fun reserve(orderId: String, lines: List<OrderLine>): String

    fun release(reservationId: String)
}
