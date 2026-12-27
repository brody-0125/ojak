package commerce.wms.domain.service

import commerce.wms.domain.model.DeviceLogin
import commerce.wms.domain.model.DeviceSession
import commerce.wms.domain.model.WmsException
import commerce.wms.domain.port.inbound.DeviceLoginCommandIn
import commerce.wms.domain.port.outbound.DeviceTokenIssuePort
import commerce.wms.domain.port.outbound.SessionStorePort

/** 단말은 인증 서버가 확인하고, 그 단말을 누가 쓰는지는 WMS가 기억한다. */
class DeviceLoginInPortAdapter(
    private val tokens: DeviceTokenIssuePort,
    private val sessions: SessionStorePort,
) : DeviceLoginCommandIn {

    override fun login(deviceId: String, deviceKey: String, workerBadge: String): DeviceLogin {
        val token = tokens.issue(deviceId, deviceKey) ?: throw WmsException.rule("DEVICE_REJECTED", "등록되지 않은 단말입니다.")
        val session = DeviceSession(deviceId, workerBadge, token.expiresAt)
        sessions.save(session)
        return DeviceLogin(token, session)
    }
}
