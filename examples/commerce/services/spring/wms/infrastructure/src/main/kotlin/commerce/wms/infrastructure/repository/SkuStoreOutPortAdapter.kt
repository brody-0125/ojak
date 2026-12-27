package commerce.wms.infrastructure.repository

import commerce.wms.domain.model.Sku
import commerce.wms.domain.port.outbound.SkuStorePort
import commerce.wms.infrastructure.jooq.tables.references.SKU
import org.jooq.Condition
import org.jooq.DSLContext
import org.jooq.impl.DSL
import org.springframework.stereotype.Repository

@Repository
class SkuStoreOutPortAdapter(private val db: DSLContext) : SkuStorePort {
    override fun find(skuId: String): Sku? = one(SKU.SKU_ID.eq(skuId))

    override fun findByBarcode(barcode: String): Sku? = one(SKU.BARCODE.eq(barcode))

    private fun one(condition: Condition): Sku? =
        db.selectFrom(SKU).where(condition).fetchOne { Sku(it.skuId!!, it.barcode!!, it.name!!, it.homeLocation!!) }

    override fun save(skuId: String, barcode: String, name: String) {
        val updated = db.update(SKU).set(SKU.BARCODE, barcode).set(SKU.NAME, name).where(SKU.SKU_ID.eq(skuId)).execute()
        if (updated > 0) return
        val next = db.select(DSL.field("nextval('location_seq')", Long::class.javaObjectType)).fetchSingle().value1()!!
        val index = next - 1
        val home = "A-%02d-%02d".format(index / 20 + 1, index % 20 + 1)
        db.insertInto(SKU)
            .set(SKU.SKU_ID, skuId)
            .set(SKU.BARCODE, barcode)
            .set(SKU.NAME, name)
            .set(SKU.HOME_LOCATION, home)
            .execute()
    }

    override fun locationExists(location: String): Boolean = db.fetchExists(SKU, SKU.HOME_LOCATION.eq(location))
}
