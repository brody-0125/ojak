package commerce.settlement.infrastructure.repository

import commerce.settlement.domain.model.Sale
import commerce.settlement.domain.port.outbound.SaleStorePort
import commerce.settlement.infrastructure.jooq.tables.references.SALE
import java.time.Instant
import java.time.ZoneOffset
import org.jooq.DSLContext
import org.springframework.stereotype.Repository

@Repository
class SaleStoreOutPortAdapter(private val db: DSLContext) : SaleStorePort {
    override fun add(sale: Sale) {
        db.insertInto(SALE)
            .set(SALE.ORDER_ID, sale.orderId)
            .set(SALE.ORDER_LINE_ID, sale.orderLineId)
            .set(SALE.SELLER_ID, sale.sellerId)
            .set(SALE.SKU_ID, sale.skuId)
            .set(SALE.QUANTITY, sale.quantity)
            .set(SALE.AMOUNT, sale.amount)
            .set(SALE.PLATFORM_DISCOUNT, sale.platformDiscount)
            .set(SALE.SELLER_DISCOUNT, sale.sellerDiscount)
            .set(SALE.COMPLETED_AT, sale.completedAt.atOffset(ZoneOffset.UTC))
            .onConflictDoNothing()
            .execute()
    }

    override fun hasSettledSince(sellerId: String, time: Instant): Boolean =
        db.fetchExists(
            SALE,
            SALE.SELLER_ID.eq(sellerId),
            SALE.COMPLETED_AT.ge(time.atOffset(ZoneOffset.UTC)),
            SALE.STATEMENT_ID.isNotNull,
        )

    override fun findSellersToSettle(time: Instant): List<String> =
        db.selectDistinct(SALE.SELLER_ID)
            .from(SALE)
            .where(SALE.STATEMENT_ID.isNull, SALE.COMPLETED_AT.lt(time.atOffset(ZoneOffset.UTC)))
            .orderBy(SALE.SELLER_ID)
            .fetch { it.value1()!! }

    override fun findUnsettled(sellerId: String, before: Instant): List<Sale> =
        db.selectFrom(SALE)
            .where(
                SALE.STATEMENT_ID.isNull,
                SALE.SELLER_ID.eq(sellerId),
                SALE.COMPLETED_AT.lt(before.atOffset(ZoneOffset.UTC)),
            )
            .orderBy(SALE.COMPLETED_AT, SALE.ORDER_ID, SALE.ORDER_LINE_ID)
            .fetch { it.toSale() }
}
