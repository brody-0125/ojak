package commerce.claim.infrastructure.adapter

import commerce.claim.infrastructure.client.order.generated.apis.OrderApi
import commerce.claim.infrastructure.client.wms.generated.apis.WmsApi
import commerce.gateway.CallPolicy
import commerce.gateway.ServiceHttp
import org.springframework.beans.factory.annotation.Value
import org.springframework.context.annotation.Bean
import org.springframework.context.annotation.Configuration
import org.springframework.web.client.RestClient

/** This file is owned by this project. Regeneration does not change it. */
@Configuration
class ClientConfiguration(
    private val builder: RestClient.Builder,
    @Value("\${service.key}") private val key: String,
) {
    private fun http(url: String, policies: List<CallPolicy>): RestClient =
        ServiceHttp.client(builder.clone().baseUrl(url), key, url, policies)

    @Bean
    fun orderApi(@Value("\${clients.order}") url: String): OrderApi =
        OrderApi(http(url, commerce.claim.infrastructure.client.order.generated.CallPolicies.ALL))

    @Bean
    fun wmsApi(@Value("\${clients.wms}") url: String): WmsApi =
        WmsApi(http(url, commerce.claim.infrastructure.client.wms.generated.CallPolicies.ALL))
}
