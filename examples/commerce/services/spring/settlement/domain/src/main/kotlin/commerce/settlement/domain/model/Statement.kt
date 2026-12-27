package commerce.settlement.domain.model

/** 셀러 한 곳의 한 주 정산서. 만든 뒤에는 바꾸지 않는다. */
data class Statement(val statementId: String, val sellerId: String, val week: Week, val totals: Totals, val lines: List<Line>) {
    /** payout은 셀러에게 지급할 금액이다. */
    data class Totals(val sales: Long, val platformDiscount: Long, val sellerDiscount: Long, val commission: Long, val payout: Long) {
        internal operator fun plus(line: Line): Totals {
            val sale = line.sale
            return Totals(
                sales + sale.amount,
                platformDiscount + sale.platformDiscount,
                sellerDiscount + sale.sellerDiscount,
                commission + line.commission,
                payout + line.payout(),
            )
        }
    }

    data class Line(val sale: Sale, val commission: Long) {
        fun payout(): Long = sale.amount - sale.sellerDiscount - commission
    }

    /** 이전 주에 구매 확정했지만 그 주의 정산서에 넣지 못한 판매 */
    fun carriedOver(line: Line): Boolean = line.sale.completedAt.isBefore(Week.startOf(week.start))

    companion object {
        /**
         * 구매 확정한 날의 수수료율이 없는 판매는 빼고 만든다. 넣을 판매가 없으면 만들지 않는다.
         *
         * @param sales 아직 정산하지 않은 판매. 지난 주까지 넣지 못한 판매도 함께 정산한다.
         */
        fun of(statementId: String, sellerId: String, week: Week, sales: List<Sale>, terms: List<Terms>): Statement? {
            val lines = sales.mapNotNull { sale ->
                Terms.at(terms, Week.date(sale.completedAt))?.let { Line(sale, it.commission(sale)) }
            }
            if (lines.isEmpty()) return null
            val totals = lines.fold(Totals(0, 0, 0, 0, 0), Totals::plus)
            return Statement(statementId, sellerId, week, totals, lines)
        }
    }
}
