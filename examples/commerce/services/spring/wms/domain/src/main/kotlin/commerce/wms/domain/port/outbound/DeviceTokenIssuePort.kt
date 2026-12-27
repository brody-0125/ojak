package commerce.wms.domain.port.outbound

import commerce.wms.domain.model.DeviceToken

interface DeviceTokenIssuePort {
    /** 등록되지 않은 단말이거나 키가 다르면 null이다. */
    fun issue(deviceId: String, deviceKey: String): DeviceToken?
}
