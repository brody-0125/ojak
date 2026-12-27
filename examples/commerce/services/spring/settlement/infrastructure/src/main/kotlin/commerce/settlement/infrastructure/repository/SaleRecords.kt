package commerce.settlement.infrastructure.repository

import commerce.settlement.domain.model.Sale
import commerce.settlement.infrastructure.jooq.tables.records.SaleRecord

internal fun SaleRecord.toSale() = Sale(
    orderId!!,
    orderLineId!!,
    sellerId!!,
    skuId!!,
    quantity!!,
    amount!!,
    platformDiscount!!,
    sellerDiscount!!,
    completedAt!!.toInstant(),
)
