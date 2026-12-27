package commerce.wms.domain.port.outbound

import commerce.wms.domain.model.DeviceSession

interface SessionStorePort {
    fun save(session: DeviceSession)

    fun find(deviceId: String): DeviceSession?
}
