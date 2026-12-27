package commerce.wms.infrastructure.repository

import commerce.wms.domain.model.Outbound
import commerce.wms.domain.port.outbound.OutboundStorePort
import commerce.wms.infrastructure.jooq.tables.references.CANCELLED_ORDER
import commerce.wms.infrastructure.jooq.tables.references.OUTBOUND
import org.jooq.Condition
import org.jooq.DSLContext
import org.jooq.JSONB
import org.jooq.impl.DSL
import org.springframework.stereotype.Repository

@Repository
class OutboundStoreOutPortAdapter(private val db: DSLContext, private val json: JsonColumn) : OutboundStorePort {
    override fun find(outboundOrderId: String): Outbound? = one(OUTBOUND.OUTBOUND_ORDER_ID.eq(outboundOrderId))

    override fun lock(outboundOrderId: String): Outbound? = locked(OUTBOUND.OUTBOUND_ORDER_ID.eq(outboundOrderId))

    override fun findByOrder(orderId: String): Outbound? = one(OUTBOUND.ORDER_ID.eq(orderId))

    override fun lockByPackage(packageId: String): Outbound? = locked(OUTBOUND.PACKAGE_ID.eq(packageId))

    private fun one(condition: Condition): Outbound? =
        db.select(OUTBOUND.DOC).from(OUTBOUND).where(condition).fetchOne { read(it.value1()!!) }

    private fun locked(condition: Condition): Outbound? =
        db.select(OUTBOUND.DOC).from(OUTBOUND).where(condition).forUpdate().fetchOne { read(it.value1()!!) }

    private fun read(doc: JSONB): Outbound = json.read(doc, Outbound::class.java)

    override fun insert(outbound: Outbound) {
        db.insertInto(OUTBOUND)
            .set(OUTBOUND.OUTBOUND_ORDER_ID, outbound.outboundOrderId)
            .set(OUTBOUND.ORDER_ID, outbound.orderId)
            .set(OUTBOUND.STATUS, outbound.status.name)
            .set(OUTBOUND.DOC, json.write(outbound))
            .execute()
    }

    override fun update(outbound: Outbound) {
        db.update(OUTBOUND)
            .set(OUTBOUND.STATUS, outbound.status.name)
            .set(OUTBOUND.PACKAGE_ID, outbound.parcel?.packageId)
            .set(OUTBOUND.DOC, json.write(outbound))
            .where(OUTBOUND.OUTBOUND_ORDER_ID.eq(outbound.outboundOrderId))
            .execute()
    }

    override fun lockOrder(orderId: String) {
        db.select(DSL.field("pg_advisory_xact_lock(hashtextextended({0}, 0))", Any::class.java, DSL.value(orderId))).fetch()
    }

    override fun markCancelled(orderId: String) {
        db.insertInto(CANCELLED_ORDER).set(CANCELLED_ORDER.ORDER_ID, orderId).onConflictDoNothing().execute()
    }

    override fun isCancelled(orderId: String): Boolean =
        db.fetchExists(CANCELLED_ORDER, CANCELLED_ORDER.ORDER_ID.eq(orderId))
}
