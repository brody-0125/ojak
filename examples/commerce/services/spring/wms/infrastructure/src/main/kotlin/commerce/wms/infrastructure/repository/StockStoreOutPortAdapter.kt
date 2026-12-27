package commerce.wms.infrastructure.repository

import commerce.wms.domain.model.Line
import commerce.wms.domain.port.outbound.StockStorePort
import commerce.wms.infrastructure.jooq.tables.references.STOCK
import org.jooq.DSLContext
import org.springframework.stereotype.Repository

@Repository
class StockStoreOutPortAdapter(private val db: DSLContext) : StockStorePort {
    override fun findAt(location: String): List<Line> =
        db.select(STOCK.SKU_ID, STOCK.QUANTITY)
            .from(STOCK)
            .where(STOCK.LOCATION.eq(location), STOCK.QUANTITY.gt(0))
            .orderBy(STOCK.SKU_ID)
            .fetch { Line(it.value1()!!, it.value2()!!) }

    override fun lock(location: String, skuId: String): Int =
        db.select(STOCK.QUANTITY)
            .from(STOCK)
            .where(STOCK.LOCATION.eq(location), STOCK.SKU_ID.eq(skuId))
            .forUpdate()
            .fetchOne { it.value1() } ?: 0

    override fun add(location: String, skuId: String, delta: Int) {
        // 빼는 경우 INSERT의 CHECK가 먼저 걸리지 않도록 줄을 만들어 두고 더한다.
        db.insertInto(STOCK)
            .set(STOCK.LOCATION, location)
            .set(STOCK.SKU_ID, skuId)
            .set(STOCK.QUANTITY, 0)
            .onConflictDoNothing()
            .execute()
        db.update(STOCK)
            .set(STOCK.QUANTITY, STOCK.QUANTITY.plus(delta))
            .where(STOCK.LOCATION.eq(location), STOCK.SKU_ID.eq(skuId))
            .execute()
    }
}
