package commerce.order.infrastructure.client.promotion.generated.infrastructure;

import org.springframework.core.ParameterizedTypeReference
import org.springframework.http.HttpHeaders
import org.springframework.http.HttpMethod
import org.springframework.http.MediaType
import org.springframework.web.client.RestClient
import org.springframework.http.ResponseEntity
import org.springframework.util.LinkedMultiValueMap

open class ApiClient(protected val client: RestClient) {

    protected inline fun <reified I : Any, reified T: Any> request(requestConfig: RequestConfig<I>): ResponseEntity<T> {
        return prepare(defaults(requestConfig))
            .retrieve()
            .toEntity(object : ParameterizedTypeReference<T>() {})
    }

    protected fun <I : Any> prepare(requestConfig: RequestConfig<I>) =
        client.method(requestConfig)
            .uri(requestConfig)
            .headers(requestConfig)
            .nullableBody(requestConfig)

    protected fun <I> defaults(requestConfig: RequestConfig<I>) =
        requestConfig.apply {
            if (body != null && headers[HttpHeaders.CONTENT_TYPE].isNullOrEmpty()) {
                headers[HttpHeaders.CONTENT_TYPE] = MediaType.APPLICATION_JSON_VALUE
            }
            if (headers[HttpHeaders.ACCEPT].isNullOrEmpty()) {
                headers[HttpHeaders.ACCEPT] = MediaType.APPLICATION_JSON_VALUE
            }
        }

    private fun <I> RestClient.method(requestConfig: RequestConfig<I>)=
        method(HttpMethod.valueOf(requestConfig.method.name))

    private fun <I> RestClient.RequestBodyUriSpec.uri(requestConfig: RequestConfig<I>) =
        uri(requestConfig.path) { builder ->
            val values: MutableMap<String, Any> = requestConfig.params.mapValuesTo(mutableMapOf()) { (_, value) -> parameterText(value) }
            requestConfig.query.forEach { (name, list) ->
                builder.queryParam(name, *list.map { value -> "query.${values.size}".let { key -> values[key] = value; "{$key}" } }.toTypedArray())
            }
            builder.build(values)
        }

    private fun <I> RestClient.RequestBodySpec.headers(requestConfig: RequestConfig<I>) =
        apply { requestConfig.headers.forEach { (name, value) -> header(name, value) } }

    private fun <I : Any> RestClient.RequestBodySpec.nullableBody(requestConfig: RequestConfig<I>): RestClient.RequestBodySpec {
        when (requestConfig.headers[HttpHeaders.CONTENT_TYPE]) {
            MediaType.MULTIPART_FORM_DATA_VALUE, MediaType.APPLICATION_FORM_URLENCODED_VALUE -> {
                val parts = LinkedMultiValueMap<String, Any>()
                @Suppress("UNCHECKED_CAST")
                (requestConfig.body as Map<String, PartConfig<*>>).forEach { (name, part) ->
                    (part.body as? Iterable<*> ?: listOf(part.body)).filterNotNull().forEach { parts.add(name, partOf(it)) }
                }
                return apply { body(parts) }
            }

            else -> {
                return apply { if (requestConfig.body != null) body(requestConfig.body) }
            }
        }
    }
}

private fun partOf(value: Any): Any = when (value) {
    is java.io.File -> org.springframework.core.io.FileSystemResource(value)
    is Number, is Boolean, is Enum<*>, is java.time.temporal.Temporal, is java.util.UUID, is java.net.URI -> parameterText(value)
    else -> value
}

/** RFC 3339 needs the seconds, which toString() leaves out when they are 0. */
fun parameterText(value: Any?): String =
    if (value is java.time.OffsetDateTime) java.time.format.DateTimeFormatter.ISO_OFFSET_DATE_TIME.format(value) else value.toString()

inline fun <reified T: Any> parseDateToQueryString(value : T): String {
        /*
        .replace("\"", "") converts the json object string to an actual string for the query parameter.
        The moshi or gson adapter allows a more generic solution instead of trying to use a native
        formatter. It also easily allows to provide a simple way to define a custom date format pattern
        inside a gson/moshi adapter.
        */
        return Serializer.jacksonObjectMapper.writeValueAsString(value).replace("\"", "")
    }
