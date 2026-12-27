package commerce.wms.infrastructure.repository

import commerce.wms.domain.model.ReturnReceipt
import commerce.wms.domain.port.outbound.ReturnStorePort
import commerce.wms.infrastructure.jooq.tables.references.RETURN_RECEIPT
import org.jooq.DSLContext
import org.springframework.stereotype.Repository

@Repository
class ReturnStoreOutPortAdapter(private val db: DSLContext, private val json: JsonColumn) : ReturnStorePort {
    override fun save(receipt: ReturnReceipt) {
        val doc = json.write(receipt)
        db.insertInto(RETURN_RECEIPT)
            .set(RETURN_RECEIPT.RETURN_ID, receipt.returnId)
            .set(RETURN_RECEIPT.DOC, doc)
            .onConflict(RETURN_RECEIPT.RETURN_ID)
            .doUpdate()
            .set(RETURN_RECEIPT.DOC, doc)
            .execute()
    }

    override fun find(returnId: String): ReturnReceipt? =
        db.select(RETURN_RECEIPT.DOC)
            .from(RETURN_RECEIPT)
            .where(RETURN_RECEIPT.RETURN_ID.eq(returnId))
            .fetchOne { json.read(it.value1()!!, ReturnReceipt::class.java) }
}
