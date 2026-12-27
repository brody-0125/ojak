package commerce.order.infrastructure.adapter

import commerce.order.infrastructure.client.catalog.generated.apis.CatalogApi
import commerce.order.infrastructure.client.inventory.generated.apis.InventoryApi
import commerce.order.infrastructure.client.member.generated.apis.MemberApi
import commerce.order.infrastructure.client.payment.generated.apis.PaymentApi
import commerce.order.infrastructure.client.point.generated.apis.PointApi
import commerce.order.infrastructure.client.promotion.generated.apis.PromotionApi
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
    fun memberApi(@Value("\${clients.member}") url: String): MemberApi =
        MemberApi(http(url, commerce.order.infrastructure.client.member.generated.CallPolicies.ALL))

    @Bean
    fun catalogApi(@Value("\${clients.catalog}") url: String): CatalogApi =
        CatalogApi(http(url, commerce.order.infrastructure.client.catalog.generated.CallPolicies.ALL))

    @Bean
    fun promotionApi(@Value("\${clients.promotion}") url: String): PromotionApi =
        PromotionApi(http(url, commerce.order.infrastructure.client.promotion.generated.CallPolicies.ALL))

    @Bean
    fun pointApi(@Value("\${clients.point}") url: String): PointApi =
        PointApi(http(url, commerce.order.infrastructure.client.point.generated.CallPolicies.ALL))

    @Bean
    fun inventoryApi(@Value("\${clients.inventory}") url: String): InventoryApi =
        InventoryApi(http(url, commerce.order.infrastructure.client.inventory.generated.CallPolicies.ALL))

    @Bean
    fun paymentApi(@Value("\${clients.payment}") url: String): PaymentApi =
        PaymentApi(http(url, commerce.order.infrastructure.client.payment.generated.CallPolicies.ALL))
}
