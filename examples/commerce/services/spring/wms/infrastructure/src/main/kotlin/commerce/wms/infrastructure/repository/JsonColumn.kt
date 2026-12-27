package commerce.wms.infrastructure.repository

import org.jooq.JSONB
import org.springframework.stereotype.Component
import tools.jackson.core.type.TypeReference
import tools.jackson.databind.json.JsonMapper

/** 도메인 객체를 jsonb 열로 바꾼다. */
@Component
class JsonColumn(private val mapper: JsonMapper) {
    fun write(value: Any): JSONB = JSONB.valueOf(mapper.writeValueAsString(value))

    fun <T> read(json: JSONB, type: Class<T>): T = mapper.readValue(json.data(), type)

    fun <T> read(json: JSONB, type: TypeReference<T>): T = mapper.readValue(json.data(), type)
}
