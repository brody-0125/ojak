package commerce.claim.api.controller

import commerce.claim.domain.model.Claim
import commerce.claim.domain.model.ClaimException
import commerce.claim.domain.model.ClaimStatus
import commerce.claim.domain.model.ClaimType
import jakarta.validation.Valid
import jakarta.validation.constraints.Min
import jakarta.validation.constraints.NotBlank
import jakarta.validation.constraints.NotNull

data class LineRequest(@field:NotNull @field:Min(0) val orderLineId: Int?, @field:NotNull @field:Min(1) val quantity: Int?)

data class CreateRequest(
    @field:NotBlank val orderId: String,
    @field:NotNull val type: ClaimType?,
    val lines: List<@NotNull @Valid LineRequest>?,
    @field:NotNull val reason: String?,
) {
    fun quantities(): Map<Int, Int> {
        val result = mutableMapOf<Int, Int>()
        for (line in lines.orEmpty()) {
            if (result.put(line.orderLineId!!, line.quantity!!) != null) throw ClaimException.invalid("같은 상품을 두 번 적었습니다.")
        }
        return result
    }
}

/** refundAmount는 카드로 돌려주는 금액. 환불 금액이 정해지기 전에는 없다. */
data class ClaimResponse(val claimId: String, val orderId: String, val type: ClaimType, val status: ClaimStatus, val refundAmount: Long?) {
    companion object {
        fun of(claim: Claim) = ClaimResponse(claim.claimId, claim.orderId, claim.type, claim.status, claim.refund?.payment)
    }
}
