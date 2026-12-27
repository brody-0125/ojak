package commerce.wms.domain.port.inbound

import commerce.wms.domain.model.Outbound

interface PackageShipCommandIn {
    fun ship(packageId: String): Outbound
}
