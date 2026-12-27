package commerce.settlement.domain.service

import commerce.settlement.domain.model.SettlementRun
import commerce.settlement.domain.model.Week
import commerce.settlement.domain.port.inbound.SettlementRunCommandIn
import commerce.settlement.domain.support.SettlementBatch
import java.time.LocalDate

class SettlementRunInPortAdapter(private val batch: SettlementBatch) : SettlementRunCommandIn {
    override fun run(periodStart: LocalDate): SettlementRun = batch.run(Week(periodStart))
}
