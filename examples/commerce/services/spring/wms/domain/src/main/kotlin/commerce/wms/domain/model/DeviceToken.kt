package commerce.wms.domain.model

import java.time.Instant

/** 인증 서버가 단말에 발급한 토큰. 단말이 게이트웨이에 보내고, WMS는 저장하지 않는다. */
data class DeviceToken(val value: String, val expiresAt: Instant)
