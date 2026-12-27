package commerce.settlement.domain.port.inbound

import commerce.settlement.domain.model.SettlementRun
import java.time.LocalDate

interface SettlementRunCommandIn {
    /** periodStart부터 한 주의 정산서를 만든다. 정산서가 이미 있는 셀러는 건너뛰므로 여러 번 실행해도 된다. */
    fun run(periodStart: LocalDate): SettlementRun
}
