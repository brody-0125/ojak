package commerce.settlement.domain.service

import commerce.settlement.domain.model.Statement
import commerce.settlement.domain.port.inbound.StatementListQueryIn
import commerce.settlement.domain.port.outbound.StatementStorePort
import java.time.LocalDate

class StatementListInPortAdapter(private val store: StatementStorePort) : StatementListQueryIn {
    override fun list(sellerId: String?, periodStart: LocalDate?): List<Statement> = store.findSummaries(sellerId, periodStart)
}
