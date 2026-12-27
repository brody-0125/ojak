package commerce.wms.domain.port.inbound

import commerce.wms.domain.model.DeviceSession

interface SessionGetQueryIn {
    fun get(deviceId: String): DeviceSession?
}
