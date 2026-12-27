package commerce.settlement.domain.port.inbound

import commerce.settlement.domain.model.Statement

interface StatementGetQueryIn {
    fun get(statementId: String): Statement
}
