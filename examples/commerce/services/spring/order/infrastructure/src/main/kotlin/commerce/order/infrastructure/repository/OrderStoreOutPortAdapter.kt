package commerce.order.infrastructure.repository

import commerce.order.domain.model.Order
import commerce.order.domain.model.OrderStatus
import commerce.order.domain.port.outbound.OrderStorePort
import commerce.order.infrastructure.jooq.tables.references.ORDERS
import java.time.Instant
import java.time.OffsetDateTime
import java.time.ZoneOffset
import org.jooq.DSLContext
import org.jooq.JSONB
import org.springframework.stereotype.Repository
import tools.jackson.databind.json.JsonMapper

/** 주문 전체는 doc에 JSON으로 두고, 조회 조건에 쓰는 값만 열로 뺀다. */
@Repository
class OrderStoreOutPortAdapter(private val db: DSLContext, private val json: JsonMapper) : OrderStorePort {
    override fun find(orderId: String): Order? =
        db.select(ORDERS.DOC).from(ORDERS).where(ORDERS.ORDER_ID.eq(orderId)).fetchOne { read(it.value1()!!) }

    override fun lock(orderId: String): Order? =
        db.select(ORDERS.DOC).from(ORDERS).where(ORDERS.ORDER_ID.eq(orderId)).forUpdate().fetchOne { read(it.value1()!!) }

    override fun findByMember(memberId: String): List<Order> =
        db.select(ORDERS.DOC)
            .from(ORDERS)
            .where(ORDERS.MEMBER_ID.eq(memberId))
            .orderBy(ORDERS.CREATED_AT.desc())
            .limit(50)
            .fetch { read(it.value1()!!) }

    override fun insert(order: Order, request: String): Boolean =
        db.insertInto(ORDERS)
            .set(ORDERS.ORDER_ID, order.orderId)
            .set(ORDERS.MEMBER_ID, order.memberId)
            .set(ORDERS.STATUS, order.status.name)
            .set(ORDERS.CREATED_AT, at(order.createdAt))
            .set(ORDERS.EXPIRES_AT, at(order.expiresAt))
            .set(ORDERS.DELIVERED_AT, at(order.deliveredAt))
            .set(ORDERS.OPEN_CLAIM, order.openClaim)
            .set(ORDERS.DOC, write(order))
            .set(ORDERS.REQUEST, request)
            .onConflictDoNothing()
            .execute() == 1

    override fun findRequest(orderId: String): String? =
        db.select(ORDERS.REQUEST).from(ORDERS).where(ORDERS.ORDER_ID.eq(orderId)).fetchOne()?.value1()

    override fun update(order: Order) {
        db.update(ORDERS)
            .set(ORDERS.STATUS, order.status.name)
            .set(ORDERS.DELIVERED_AT, at(order.deliveredAt))
            .set(ORDERS.OPEN_CLAIM, order.openClaim)
            .set(ORDERS.DOC, write(order))
            .where(ORDERS.ORDER_ID.eq(order.orderId))
            .execute()
    }

    override fun findUnpaidExpired(now: Instant): List<String> =
        db.select(ORDERS.ORDER_ID)
            .from(ORDERS)
            .where(ORDERS.STATUS.eq(OrderStatus.PENDING_PAYMENT.name), ORDERS.EXPIRES_AT.lt(at(now)))
            .limit(100)
            .fetch { it.value1()!! }

    override fun findDeliveredBefore(time: Instant): List<String> =
        db.select(ORDERS.ORDER_ID)
            .from(ORDERS)
            .where(ORDERS.STATUS.eq(OrderStatus.DELIVERED.name), ORDERS.OPEN_CLAIM.isFalse, ORDERS.DELIVERED_AT.lt(at(time)))
            .limit(100)
            .fetch { it.value1()!! }

    private fun at(instant: Instant?): OffsetDateTime? = instant?.atOffset(ZoneOffset.UTC)

    private fun write(order: Order): JSONB = JSONB.valueOf(json.writeValueAsString(order))

    private fun read(doc: JSONB): Order = json.readValue(doc.data(), Order::class.java)
}
