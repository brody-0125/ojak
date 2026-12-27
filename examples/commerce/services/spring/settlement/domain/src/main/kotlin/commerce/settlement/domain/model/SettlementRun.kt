package commerce.settlement.domain.model

import java.time.LocalDate

/**
 * @property created 이번에 만든 정산서의 수
 * @property waitingForTerms 수수료율이 없어 정산하지 않은 판매가 있는 셀러
 * @property failed 오류가 나서 다시 실행해야 하는 셀러
 */
data class SettlementRun(val periodStart: LocalDate, val created: Int, val waitingForTerms: List<String>, val failed: List<String>)
