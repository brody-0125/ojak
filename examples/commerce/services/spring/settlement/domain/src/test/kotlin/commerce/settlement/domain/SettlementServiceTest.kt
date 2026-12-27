package commerce.settlement.domain

import commerce.settlement.domain.model.Sale
import commerce.settlement.domain.model.SettlementException
import commerce.settlement.domain.model.SettlementRun
import commerce.settlement.domain.model.Statement
import commerce.settlement.domain.model.Terms
import commerce.settlement.domain.model.Week
import commerce.settlement.domain.port.outbound.EventRecordPort
import commerce.settlement.domain.port.outbound.SaleStorePort
import commerce.settlement.domain.port.outbound.SellerLockPort
import commerce.settlement.domain.port.outbound.StatementStorePort
import commerce.settlement.domain.port.outbound.TermsStorePort
import commerce.settlement.domain.port.outbound.TransactionRunPort
import commerce.settlement.domain.service.SaleRecordInPortAdapter
import commerce.settlement.domain.service.SettlementRunInPortAdapter
import commerce.settlement.domain.service.TermsPutInPortAdapter
import commerce.settlement.domain.service.WeeklySettlementRunInPortAdapter
import commerce.settlement.domain.support.SettlementBatch
import java.time.Clock
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.ZoneOffset
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertFalse
import org.junit.jupiter.api.Assertions.assertThrows
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.Test

class SettlementServiceTest {
    private val unsettled = mutableListOf<Sale>()
    private val termsList = mutableListOf<Terms>()
    private val statementList = mutableListOf<Statement>()
    private var broken: String? = null
    private var now = MONDAY

    private val lock = object : SellerLockPort {
        override fun lock(sellerId: String) {
            check(sellerId != broken) { "시험용 오류" }
        }
    }
    private val sales = object : SaleStorePort {
        override fun add(sale: Sale) {
            unsettled += sale
        }

        override fun hasSettledSince(sellerId: String, time: Instant) =
            statementList.filter { it.sellerId == sellerId }.flatMap { it.lines }.any { !it.sale.completedAt.isBefore(time) }

        override fun findSellersToSettle(time: Instant) =
            unsettled.filter { it.completedAt.isBefore(time) }.map { it.sellerId }.distinct().sorted()

        override fun findUnsettled(sellerId: String, before: Instant) =
            unsettled.filter { it.sellerId == sellerId && it.completedAt.isBefore(before) }
    }
    private val terms = object : TermsStorePort {
        override fun put(terms: Terms) {
            termsList.removeIf { it.sellerId == terms.sellerId && it.effectiveFrom == terms.effectiveFrom }
            termsList += terms
        }

        override fun find(sellerId: String) = termsList.filter { it.sellerId == sellerId }
    }
    private val statements = object : StatementStorePort {
        override fun exists(sellerId: String, week: Week) = statementList.any { it.sellerId == sellerId && it.week == week }

        override fun insert(statement: Statement) {
            statementList += statement
            statement.lines.forEach { unsettled.remove(it.sale) }
        }

        override fun findSummaries(sellerId: String?, periodStart: LocalDate?) = statementList

        override fun find(statementId: String) = statementList.firstOrNull { it.statementId == statementId }
    }
    private val processed = object : EventRecordPort {
        private val seen = mutableSetOf<String>()

        override fun markFirst(eventId: String) = seen.add(eventId)
    }
    private val tx = object : TransactionRunPort {
        override fun <T> run(work: () -> T): T = work()
    }
    private val clock = object : Clock() {
        override fun getZone(): ZoneId = ZoneOffset.UTC

        override fun withZone(zone: ZoneId): Clock = this

        override fun instant(): Instant = now
    }

    private val batch = SettlementBatch(lock, sales, terms, statements, tx, clock)
    private val saleRecord = SaleRecordInPortAdapter(sales, processed, tx)
    private val termsPut = TermsPutInPortAdapter(lock, sales, terms, tx)
    private val settlementRun = SettlementRunInPortAdapter(batch)
    private val weeklyRun = WeeklySettlementRunInPortAdapter(batch, clock)

    private fun sold(order: String, seller: String, amount: Long, platform: Long, own: Long, at: Instant) {
        saleRecord.record("event-$order", listOf(Sale(order, 1, seller, "SKU", 1, amount, platform, own, at)))
    }

    private fun terms(seller: String, from: String, basisPoints: Int) {
        termsPut.put(Terms(seller, LocalDate.parse(from), basisPoints))
    }

    private fun rejects(code: String, work: () -> Unit) {
        assertEquals(code, assertThrows(SettlementException::class.java) { work() }.code)
    }

    @Test
    fun `플랫폼이 부담한 할인은 빼지 않고 셀러가 부담한 할인과 수수료를 빼고 지급한다`() {
        terms("S1", "2026-12-01", 1000)
        sold("o1", "S1", 39000, 2340, 1560, WEDNESDAY)
        sold("o1", "S1", 39000, 2340, 1560, WEDNESDAY)
        sold("o2", "S1", 999, 0, 0, WEDNESDAY)
        assertEquals(1, settlementRun.run(WEEK).created)
        val statement = statementList.first()
        assertEquals(Statement.Totals(39999, 2340, 1560, 3744L + 99, 33696L + 900), statement.totals)
        assertEquals(LocalDate.parse("2026-12-20"), statement.week.end())
        assertEquals(LocalDate.parse("2026-12-25"), statement.week.payoutDate())
    }

    @Test
    fun `한 주는 한국 시간 월요일 0시에 바뀐다`() {
        terms("S1", "2026-12-01", 0)
        sold("last", "S1", 100, 0, 0, MONDAY.minusMillis(1))
        sold("next", "S1", 200, 0, 0, MONDAY)
        weeklyRun.run()
        assertEquals(100, statementList.first().totals.sales)
        rejects("PERIOD_NOT_CLOSED") { settlementRun.run(NEXT) }
        rejects("INVALID_REQUEST") { settlementRun.run(WEEK.plusDays(1)) }
        now = NEXT_MONDAY.minusMillis(1)
        assertEquals(WEEK, weeklyRun.run().periodStart)
        now = NEXT_MONDAY
        assertEquals(NEXT, weeklyRun.run().periodStart)
        assertEquals(200, statementList.last().totals.sales)
    }

    @Test
    fun `다시 실행해도 정산서가 늘지 않고 늦게 온 판매는 다음 주에 넣는다`() {
        terms("S1", "2026-12-01", 0)
        sold("o1", "S1", 100, 0, 0, WEDNESDAY)
        settlementRun.run(WEEK)
        sold("late", "S1", 200, 0, 0, WEDNESDAY)
        assertEquals(SettlementRun(WEEK, 0, emptyList(), emptyList()), settlementRun.run(WEEK))
        now = NEXT_MONDAY
        settlementRun.run(NEXT)
        assertEquals(2, statementList.size)
        val next = statementList.last()
        assertTrue(next.carriedOver(next.lines.first()))
        assertFalse(statementList.first().carriedOver(statementList.first().lines.first()))
    }

    @Test
    fun `수수료율은 구매 확정한 날의 것을 쓰고 없으면 등록할 때까지 기다린다`() {
        terms("S1", "2026-12-17", 500)
        sold("before", "S1", 1000, 0, 0, WEDNESDAY)
        assertEquals(listOf("S1"), settlementRun.run(WEEK).waitingForTerms)
        assertEquals(0, statementList.size)
        terms("S1", "2026-12-16", 1000)
        sold("after", "S1", 1000, 0, 0, WEDNESDAY.plusSeconds(86400))
        assertEquals(1, settlementRun.run(WEEK).created)
        assertEquals(100L + 50, statementList.first().totals.commission)
    }

    @Test
    fun `정산에 쓴 수수료율은 바꿀 수 없다`() {
        terms("S1", "2026-12-01", 1000)
        sold("o1", "S1", 1000, 0, 0, WEDNESDAY)
        terms("S1", "2026-12-01", 900)
        settlementRun.run(WEEK)
        terms("S1", "2026-12-01", 900)
        rejects("TERMS_SETTLED") { terms("S1", "2026-12-01", 800) }
        rejects("TERMS_SETTLED") { terms("S1", "2026-12-16", 800) }
        terms("S1", "2026-12-17", 800)
    }

    @Test
    fun `한 셀러가 실패해도 나머지는 정산하고 다시 실행하면 이어서 한다`() {
        for (seller in listOf("S1", "S2")) {
            terms(seller, "2026-12-01", 0)
            sold("o-$seller", seller, 100, 0, 0, WEDNESDAY)
        }
        broken = "S1"
        assertEquals(SettlementRun(WEEK, 1, emptyList(), listOf("S1")), settlementRun.run(WEEK))
        broken = null
        assertEquals(1, settlementRun.run(WEEK).created)
    }

    private companion object {
        val WEEK: LocalDate = LocalDate.parse("2026-12-14")
        val NEXT: LocalDate = WEEK.plusWeeks(1)

        /** 한국 시간 12월 21일 월요일 0시와 12월 28일 월요일 0시 */
        val MONDAY: Instant = Instant.parse("2026-12-20T15:00:00Z")
        val NEXT_MONDAY: Instant = Instant.parse("2026-12-27T15:00:00Z")
        val WEDNESDAY: Instant = Instant.parse("2026-12-16T03:00:00Z")
    }
}
