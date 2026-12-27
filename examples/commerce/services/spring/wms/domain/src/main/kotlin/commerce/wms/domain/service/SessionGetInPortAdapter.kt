package commerce.wms.domain.service

import commerce.wms.domain.model.DeviceSession
import commerce.wms.domain.port.inbound.SessionGetQueryIn
import commerce.wms.domain.port.outbound.SessionStorePort

class SessionGetInPortAdapter(
    private val sessions: SessionStorePort,
) : SessionGetQueryIn {
    override fun get(deviceId: String): DeviceSession? = sessions.find(deviceId)
}
