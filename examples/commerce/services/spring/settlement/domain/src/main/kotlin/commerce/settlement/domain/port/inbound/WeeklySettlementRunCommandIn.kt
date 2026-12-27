package commerce.settlement.domain.port.inbound

import commerce.settlement.domain.model.SettlementRun

interface WeeklySettlementRunCommandIn {
    /** 마지막으로 끝난 주를 정산한다. */
    fun run(): SettlementRun
}
