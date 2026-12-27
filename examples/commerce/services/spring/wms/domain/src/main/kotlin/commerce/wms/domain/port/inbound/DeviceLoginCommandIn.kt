package commerce.wms.domain.port.inbound

import commerce.wms.domain.model.DeviceLogin

interface DeviceLoginCommandIn {
    fun login(deviceId: String, deviceKey: String, workerBadge: String): DeviceLogin
}
