package commerce.order.infrastructure.adapter

import commerce.order.domain.model.OrderLine
import commerce.order.infrastructure.client.promotion.generated.models.QuoteLine

internal fun quoteLines(lines: List<OrderLine>): List<QuoteLine> = lines.map {
    QuoteLine(skuId = it.skuId, productId = it.productId, sellerId = it.sellerId, quantity = it.quantity, unitPrice = it.unitPrice)
}
