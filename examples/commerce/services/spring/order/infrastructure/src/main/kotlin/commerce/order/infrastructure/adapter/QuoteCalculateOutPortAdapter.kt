package commerce.order.infrastructure.adapter

import commerce.order.domain.model.OrderLine
import commerce.order.domain.model.Quote
import commerce.order.domain.port.outbound.QuoteCalculatePort
import commerce.order.infrastructure.client.promotion.generated.apis.PromotionApi
import commerce.order.infrastructure.client.promotion.generated.models.QuoteCouponResult
import commerce.order.infrastructure.client.promotion.generated.models.QuoteRequest
import org.springframework.stereotype.Component

@Component
class QuoteCalculateOutPortAdapter(private val promotion: PromotionApi) : QuoteCalculatePort {
    override fun quote(lines: List<OrderLine>, couponIds: List<String>): Quote {
        val quote = remote("promotion") { promotion.quote(QuoteRequest(couponIds = couponIds, lines = quoteLines(lines))) }
        val discounts = requireNotNull(quote.lines).associate { it.skuId to it.discount }
        val allApplied = requireNotNull(quote.coupons).none { it.result == QuoteCouponResult.Result.NOT_APPLICABLE }
        return Quote(quote.items, quote.discount, quote.shippingFee, discounts, allApplied)
    }
}
