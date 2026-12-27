package commerce.wms.infrastructure.repository

import commerce.wms.domain.model.DeviceSession
import commerce.wms.domain.port.outbound.SessionStorePort
import java.time.Duration
import java.time.Instant
import org.springframework.data.redis.core.StringRedisTemplate
import org.springframework.stereotype.Component
import tools.jackson.databind.json.JsonMapper

/** 단말 세션은 만료 시각에 Redis가 지운다. */
@Component
class SessionStoreOutPortAdapter(private val redis: StringRedisTemplate, private val json: JsonMapper) : SessionStorePort {
    override fun save(session: DeviceSession) {
        val ttl = Duration.between(Instant.now(), session.expiresAt)
        redis.opsForValue().set("device-session:" + session.deviceId, json.writeValueAsString(session), ttl)
    }

    override fun find(deviceId: String): DeviceSession? =
        redis.opsForValue().get("device-session:$deviceId")?.let { json.readValue(it, DeviceSession::class.java) }
}
