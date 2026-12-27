package commerce.settlement.domain.port.outbound

import commerce.settlement.domain.model.Statement
import commerce.settlement.domain.model.Week
import java.time.LocalDate

interface StatementStorePort {
    fun exists(sellerId: String, week: Week): Boolean

    /** 정산서를 저장하고 그 안의 판매를 정산한 것으로 바꾼다. */
    fun insert(statement: Statement)

    /** 최근 주부터 200개까지 돌려준다. lines는 비어 있다. */
    fun findSummaries(sellerId: String?, periodStart: LocalDate?): List<Statement>

    fun find(statementId: String): Statement?
}
