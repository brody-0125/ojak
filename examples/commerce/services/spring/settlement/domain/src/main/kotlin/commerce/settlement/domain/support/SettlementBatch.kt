package commerce.settlement.domain.support

import commerce.settlement.domain.model.SettlementException
import commerce.settlement.domain.model.SettlementRun
import commerce.settlement.domain.model.Statement
import commerce.settlement.domain.model.Week
import commerce.settlement.domain.port.outbound.SaleStorePort
import commerce.settlement.domain.port.outbound.SellerLockPort
import commerce.settlement.domain.port.outbound.StatementStorePort
import commerce.settlement.domain.port.outbound.TermsStorePort
import commerce.settlement.domain.port.outbound.TransactionRunPort
import java.time.Clock
import java.util.UUID

/** 한 주의 정산. 셀러마다 트랜잭션을 나눠, 한 곳이 실패해도 나머지는 정산한다. */
class SettlementBatch(
    private val lock: SellerLockPort,
    private val sales: SaleStorePort,
    private val terms: TermsStorePort,
    private val statements: StatementStorePort,
    private val tx: TransactionRunPort,
    private val clock: Clock,
) {
    private data class Settled(val created: Boolean, val waiting: Boolean)

    fun run(week: Week): SettlementRun {
        if (!week.closed(clock.instant())) {
            throw SettlementException.conflict("PERIOD_NOT_CLOSED", "아직 끝나지 않은 주는 정산할 수 없습니다.")
        }
        var created = 0
        val waiting = mutableListOf<String>()
        val failed = mutableListOf<String>()
        for (seller in sales.findSellersToSettle(week.endsBefore())) {
            try {
                val result = tx.run { settle(seller, week) }
                if (result.created) created++
                if (result.waiting) waiting += seller
            } catch (e: RuntimeException) {
                LOG.log(System.Logger.Level.ERROR, "셀러 ${seller}의 ${week.start} 정산 실패", e)
                failed += seller
            }
        }
        return SettlementRun(week.start, created, waiting, failed)
    }

    private fun settle(seller: String, week: Week): Settled {
        lock.lock(seller)
        val unsettled = sales.findUnsettled(seller, week.endsBefore())
        val id = "stm_" + UUID.randomUUID().toString().replace("-", "")
        val statement = Statement.of(id, seller, week, unsettled, terms.find(seller))
        // 이 주의 정산서를 만든 뒤에 도착한 판매는 다음 주 정산서에 넣는다.
        val create = statement != null && !statements.exists(seller, week)
        if (create) statements.insert(statement!!)
        return Settled(create, (statement?.lines?.size ?: 0) < unsettled.size)
    }

    private companion object {
        val LOG: System.Logger = System.getLogger(SettlementBatch::class.java.name)
    }
}
