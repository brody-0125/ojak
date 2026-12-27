package commerce.settlement.infrastructure.repository

import commerce.settlement.domain.model.Statement
import commerce.settlement.domain.model.Week
import commerce.settlement.domain.port.outbound.StatementStorePort
import commerce.settlement.infrastructure.jooq.tables.records.StatementRecord
import commerce.settlement.infrastructure.jooq.tables.references.SALE
import commerce.settlement.infrastructure.jooq.tables.references.STATEMENT
import java.time.LocalDate
import org.jooq.DSLContext
import org.springframework.stereotype.Repository

@Repository
class StatementStoreOutPortAdapter(private val db: DSLContext) : StatementStorePort {
    override fun exists(sellerId: String, week: Week): Boolean =
        db.fetchExists(STATEMENT, STATEMENT.SELLER_ID.eq(sellerId), STATEMENT.PERIOD_START.eq(week.start))

    override fun insert(statement: Statement) {
        val totals = statement.totals
        db.insertInto(STATEMENT)
            .set(STATEMENT.STATEMENT_ID, statement.statementId)
            .set(STATEMENT.SELLER_ID, statement.sellerId)
            .set(STATEMENT.PERIOD_START, statement.week.start)
            .set(STATEMENT.SALES, totals.sales)
            .set(STATEMENT.PLATFORM_DISCOUNT, totals.platformDiscount)
            .set(STATEMENT.SELLER_DISCOUNT, totals.sellerDiscount)
            .set(STATEMENT.COMMISSION, totals.commission)
            .set(STATEMENT.PAYOUT, totals.payout)
            .execute()
        statement.lines.chunked(500).forEach { chunk ->
            val updates = chunk.map {
                db.update(SALE)
                    .set(SALE.STATEMENT_ID, statement.statementId)
                    .set(SALE.COMMISSION, it.commission)
                    .where(SALE.ORDER_ID.eq(it.sale.orderId), SALE.ORDER_LINE_ID.eq(it.sale.orderLineId))
            }
            db.batch(updates).execute()
        }
    }

    override fun findSummaries(sellerId: String?, periodStart: LocalDate?): List<Statement> {
        val conditions = listOfNotNull(
            sellerId?.let { STATEMENT.SELLER_ID.eq(it) },
            periodStart?.let { STATEMENT.PERIOD_START.eq(it) },
        )
        return db.selectFrom(STATEMENT)
            .where(conditions)
            .orderBy(STATEMENT.PERIOD_START.desc(), STATEMENT.SELLER_ID)
            .limit(200)
            .fetch { it.toStatement(emptyList()) }
    }

    override fun find(statementId: String): Statement? {
        val lines = db.selectFrom(SALE)
            .where(SALE.STATEMENT_ID.eq(statementId))
            .orderBy(SALE.COMPLETED_AT, SALE.ORDER_ID, SALE.ORDER_LINE_ID)
            .fetch { Statement.Line(it.toSale(), it.commission!!) }
        return db.selectFrom(STATEMENT)
            .where(STATEMENT.STATEMENT_ID.eq(statementId))
            .fetchOne { it.toStatement(lines) }
    }

    private fun StatementRecord.toStatement(lines: List<Statement.Line>) = Statement(
        statementId!!,
        sellerId!!,
        Week(periodStart!!),
        Statement.Totals(sales!!, platformDiscount!!, sellerDiscount!!, commission!!, payout!!),
        lines,
    )
}
