package commerce.settlement.domain.model

import java.time.DayOfWeek
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.temporal.TemporalAdjusters

/** 정산 주. 한국 시간으로 월요일부터 일요일까지다. */
data class Week(val start: LocalDate) {
    init {
        if (start.dayOfWeek != DayOfWeek.MONDAY) throw SettlementException.invalid("정산 주는 월요일로 적습니다.")
    }

    fun end(): LocalDate = start.plusDays(6)

    /** 이 시각부터는 다음 주다. */
    fun endsBefore(): Instant = startOf(start.plusWeeks(1))

    /** 정산 주가 끝난 뒤의 금요일 */
    fun payoutDate(): LocalDate = start.plusDays(11)

    fun closed(now: Instant): Boolean = !now.isBefore(endsBefore())

    companion object {
        private val SEOUL: ZoneId = ZoneId.of("Asia/Seoul")

        /** now에 이미 끝난 주 가운데 마지막 주 */
        fun lastClosed(now: Instant): Week =
            Week(date(now).with(TemporalAdjusters.previousOrSame(DayOfWeek.MONDAY)).minusWeeks(1))

        fun date(at: Instant): LocalDate = at.atZone(SEOUL).toLocalDate()

        fun startOf(date: LocalDate): Instant = date.atStartOfDay(SEOUL).toInstant()
    }
}
