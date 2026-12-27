package commerce.settlement.api.controller

import commerce.settlement.domain.model.Statement
import jakarta.validation.constraints.Max
import jakarta.validation.constraints.Min
import jakarta.validation.constraints.NotNull
import java.time.Instant
import java.time.LocalDate

data class TermsRequest(@field:NotNull @field:Min(0) @field:Max(10_000) val commissionBasisPoints: Int?)

data class RunRequest(@field:NotNull val periodStart: LocalDate?)

/** lines는 상세 조회에서만 채운다. */
data class StatementResponse(
    val statementId: String,
    val sellerId: String,
    val periodStart: LocalDate,
    val periodEnd: LocalDate,
    val payoutDate: LocalDate,
    val sales: Long,
    val platformDiscount: Long,
    val sellerDiscount: Long,
    val commission: Long,
    val payout: Long,
    val lines: List<LineResponse>?,
) {
    companion object {
        fun of(statement: Statement, lines: List<LineResponse>?): StatementResponse {
            val totals = statement.totals
            return StatementResponse(
                statement.statementId,
                statement.sellerId,
                statement.week.start,
                statement.week.end(),
                statement.week.payoutDate(),
                totals.sales,
                totals.platformDiscount,
                totals.sellerDiscount,
                totals.commission,
                totals.payout,
                lines,
            )
        }
    }
}

data class LineResponse(
    val orderId: String,
    val orderLineId: Int,
    val skuId: String,
    val quantity: Int,
    val sales: Long,
    val platformDiscount: Long,
    val sellerDiscount: Long,
    val commission: Long,
    val payout: Long,
    val completedAt: Instant,
    val carriedOver: Boolean,
) {
    companion object {
        fun of(statement: Statement, line: Statement.Line): LineResponse {
            val sale = line.sale
            return LineResponse(
                sale.orderId,
                sale.orderLineId,
                sale.skuId,
                sale.quantity,
                sale.amount,
                sale.platformDiscount,
                sale.sellerDiscount,
                line.commission,
                line.payout(),
                sale.completedAt,
                statement.carriedOver(line),
            )
        }
    }
}

data class StatementListResponse(val items: List<StatementResponse>)
