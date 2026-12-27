package commerce.settlement.domain.port.inbound

import commerce.settlement.domain.model.Statement
import java.time.LocalDate

interface StatementListQueryIn {
    /** 조건이 null이면 모두 찾는다. lines는 비어 있다. */
    fun list(sellerId: String?, periodStart: LocalDate?): List<Statement>
}
