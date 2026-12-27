package commerce.wms.infrastructure.adapter

import commerce.wms.infrastructure.client.order.generated.apis.OrderApi
import commerce.wms.infrastructure.client.shipping.generated.apis.ShippingApi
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
        OrderApi(http(url, commerce.wms.infrastructure.client.order.generated.CallPolicies.ALL))

    @Bean
    fun shippingApi(@Value("\${clients.shipping}") url: String): ShippingApi =
        ShippingApi(http(url, commerce.wms.infrastructure.client.shipping.generated.CallPolicies.ALL))
}
