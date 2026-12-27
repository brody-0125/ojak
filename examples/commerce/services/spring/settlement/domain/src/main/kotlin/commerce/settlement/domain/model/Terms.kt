package commerce.settlement.domain.model

import java.time.LocalDate

/** 셀러와 정한 판매 수수료율. effectiveFrom부터 구매 확정한 판매에 적용한다. 100bp가 1%다. */
data class Terms(val sellerId: String, val effectiveFrom: LocalDate, val commissionBasisPoints: Int) {
    /** 플랫폼이 부담한 할인은 셀러가 받을 금액이므로 빼지 않고, 셀러가 부담한 할인만 뺀 금액에 매긴다. 원 미만은 버린다. */
    internal fun commission(sale: Sale): Long = (sale.amount - sale.sellerDiscount) * commissionBasisPoints / 10_000

    companion object {
        internal fun at(terms: List<Terms>, date: LocalDate): Terms? =
            terms.filter { !it.effectiveFrom.isAfter(date) }.maxByOrNull { it.effectiveFrom }
    }
}
