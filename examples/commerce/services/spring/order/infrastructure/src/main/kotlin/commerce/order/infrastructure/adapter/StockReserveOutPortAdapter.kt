package commerce.order.infrastructure.adapter

import commerce.order.domain.model.OrderLine
import commerce.order.domain.port.outbound.StockReservePort
import commerce.order.infrastructure.client.inventory.generated.apis.InventoryApi
import commerce.order.infrastructure.client.inventory.generated.models.Line
import commerce.order.infrastructure.client.inventory.generated.models.ReservationRequest
import org.springframework.stereotype.Component

@Component
class StockReserveOutPortAdapter(private val api: InventoryApi) : StockReservePort {
    override fun reserve(orderId: String, lines: List<OrderLine>): String {
        val request = ReservationRequest(orderId = orderId, lines = lines.map { Line(skuId = it.skuId, quantity = it.quantity) })
        return remote("inventory") { api.reserveStock(orderId, request) }.reservationId
    }

    override fun release(reservationId: String) = remote("inventory") { api.releaseReservation(reservationId) }
}
