package commerce.wms.domain.model

import java.time.Instant

/** 단말과 그 단말을 쓰는 작업자. 단말마다 하나이고, 다시 로그인하면 바뀐다. */
data class DeviceSession(val deviceId: String, val workerBadge: String, val expiresAt: Instant)
