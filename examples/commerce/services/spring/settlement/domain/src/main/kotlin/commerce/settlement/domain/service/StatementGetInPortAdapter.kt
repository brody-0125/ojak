package commerce.settlement.domain.service

import commerce.settlement.domain.model.SettlementException
import commerce.settlement.domain.model.Statement
import commerce.settlement.domain.port.inbound.StatementGetQueryIn
import commerce.settlement.domain.port.outbound.StatementStorePort

class StatementGetInPortAdapter(private val store: StatementStorePort) : StatementGetQueryIn {
    override fun get(statementId: String): Statement = store.find(statementId) ?: throw SettlementException.notFound()
}
