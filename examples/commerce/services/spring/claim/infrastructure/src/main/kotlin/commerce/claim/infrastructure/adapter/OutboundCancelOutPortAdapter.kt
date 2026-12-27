package commerce.claim.infrastructure.adapter

import commerce.claim.domain.port.outbound.OutboundCancelPort
import commerce.claim.infrastructure.client.wms.generated.apis.WmsApi
import org.springframework.stereotype.Component

@Component
class OutboundCancelOutPortAdapter(private val api: WmsApi) : OutboundCancelPort {
    override fun cancel(orderId: String) {
        remote("wms") { api.cancelOutboundOrder(orderId) }
    }
}
