package commerce.wms.domain.service

import commerce.wms.domain.model.Outbound
import commerce.wms.domain.model.OutboundStatus
import commerce.wms.domain.model.WmsException
import commerce.wms.domain.port.inbound.PackageShipCommandIn
import commerce.wms.domain.port.outbound.OutboundStorePort
import commerce.wms.domain.port.outbound.TransactionRunPort
import commerce.wms.domain.port.outbound.WarehouseEventPublishPort
import java.time.Instant

class PackageShipInPortAdapter(
    private val outbounds: OutboundStorePort,
    private val events: WarehouseEventPublishPort,
    private val tx: TransactionRunPort,
) : PackageShipCommandIn {

    override fun ship(packageId: String): Outbound = tx.run {
        val outbound = outbounds.lockByPackage(packageId) ?: throw WmsException.notFound("상자")
        if (outbound.status == OutboundStatus.SHIPPED) return@run outbound
        val shipped = outbound.shipped(Instant.now())
        outbounds.update(shipped)
        events.shipped(shipped)
        shipped
    }
}
