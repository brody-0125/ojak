package commerce.wms.infrastructure.repository

import commerce.wms.domain.model.Inbound
import commerce.wms.domain.port.outbound.InboundStorePort
import commerce.wms.infrastructure.jooq.tables.references.INBOUND
import org.jooq.DSLContext
import org.springframework.stereotype.Repository

@Repository
class InboundStoreOutPortAdapter(private val db: DSLContext, private val json: JsonColumn) : InboundStorePort {
    override fun insert(inbound: Inbound): Boolean =
        db.insertInto(INBOUND)
            .set(INBOUND.INBOUND_ORDER_ID, inbound.inboundOrderId)
            .set(INBOUND.STATUS, inbound.status.name)
            .set(INBOUND.DOC, json.write(inbound))
            .onConflictDoNothing()
            .execute() == 1

    override fun find(inboundOrderId: String): Inbound? =
        db.select(INBOUND.DOC)
            .from(INBOUND)
            .where(INBOUND.INBOUND_ORDER_ID.eq(inboundOrderId))
            .fetchOne { json.read(it.value1()!!, Inbound::class.java) }

    override fun update(inbound: Inbound) {
        db.update(INBOUND)
            .set(INBOUND.STATUS, inbound.status.name)
            .set(INBOUND.DOC, json.write(inbound))
            .where(INBOUND.INBOUND_ORDER_ID.eq(inbound.inboundOrderId))
            .execute()
    }
}
