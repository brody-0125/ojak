package commerce.settlement.domain.service

import commerce.settlement.domain.model.SettlementRun
import commerce.settlement.domain.model.Week
import commerce.settlement.domain.port.inbound.WeeklySettlementRunCommandIn
import commerce.settlement.domain.support.SettlementBatch
import java.time.Clock

class WeeklySettlementRunInPortAdapter(private val batch: SettlementBatch, private val clock: Clock) : WeeklySettlementRunCommandIn {
    override fun run(): SettlementRun = batch.run(Week.lastClosed(clock.instant()))
}
