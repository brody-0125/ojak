package commerce.claim.domain.model

/** 취소나 반품 신청. rejection은 거절한 이유다. 같은 멱등 키로 다시 요청하면 같은 이유로 거절한다. */
data class Claim(
    val claimId: String,
    val orderId: String,
    val memberId: String,
    val type: ClaimType,
    val reason: String,
    val status: ClaimStatus,
    val lines: List<ClaimLine>,
    val order: OrderSnapshot,
    val refund: Refund? = null,
    val allLinesReturned: Boolean = false,
    val rejection: Rejection? = null,
) {
    data class Rejection(val code: String, val message: String)

    fun cancelled(refunded: Long): Claim =
        copy(status = ClaimStatus.COMPLETED, refund = Refund(refunded, 0), allLinesReturned = false, rejection = null)

    fun rejected(code: String, message: String): Claim =
        copy(status = ClaimStatus.REJECTED, rejection = Rejection(code, message))

    /**
     * 검수에서 인정한 수량만큼 환불 금액을 정한다. 인정한 상품이 없으면 거절로 끝난다.
     *
     * @param accepted 상품별로 인정한 수량
     */
    fun inspected(accepted: Map<String, Int>, earlier: List<Claim>): Claim {
        if (status != ClaimStatus.APPROVED) return this
        val left = accepted.toMutableMap()
        // 같은 상품이 주문에 두 줄로 있으면 앞줄부터 채운다.
        val next = lines.map {
            val quantity = minOf(it.quantity, left[it.skuId] ?: 0)
            left.merge(it.skuId, -quantity, Int::plus)
            it.copy(accepted = quantity)
        }
        if (next.all { it.accepted == 0 }) {
            val rejection = Rejection("RETURN_REJECTED", "검수에서 반품으로 인정하지 않았습니다.")
            return copy(status = ClaimStatus.REJECTED, lines = next, refund = null, allLinesReturned = false, rejection = rejection)
        }
        val before = returned(earlier)
        val after = before.toMutableMap()
        next.forEach { after.merge(it.orderLineId, it.accepted, Int::plus) }
        // 내림으로 생기는 차이가 쌓이지 않도록 누적 금액의 차이로 계산한다.
        val amount = order.refundUpTo(after).minus(order.refundUpTo(before))
        val all = order.lines.all { (after[it.orderLineId] ?: 0) == it.delivered() }
        return copy(status = ClaimStatus.REFUNDING, lines = next, refund = amount, allLinesReturned = all, rejection = null)
    }

    fun refunded(): Claim =
        if (status == ClaimStatus.REFUNDING) copy(status = ClaimStatus.COMPLETED, rejection = null) else this

    companion object {
        fun cancel(claimId: String, order: OrderSnapshot, reason: String): Claim {
            if (order.status !in listOf("PENDING_PAYMENT", "PAID", "PREPARING")) {
                throw ClaimException.conflict("NOT_CANCELLABLE", "출고했거나 이미 취소한 주문은 취소할 수 없습니다.")
            }
            return Claim(claimId, order.orderId, order.memberId, ClaimType.CANCEL, reason, ClaimStatus.REQUESTED, emptyList(), order)
        }

        /**
         * requested가 비어 있으면 남은 상품을 모두 반품한다.
         *
         * @param earlier 같은 주문의 지난 신청
         */
        fun returning(
            claimId: String,
            order: OrderSnapshot,
            requested: Map<Int, Int>,
            reason: String,
            earlier: List<Claim>,
        ): Claim {
            if (order.status != "DELIVERED") {
                throw ClaimException.conflict("NOT_RETURNABLE", "배송이 끝나고 구매 확정하지 않은 주문만 반품할 수 있습니다.")
            }
            if (earlier.any { it.status.open() }) {
                throw ClaimException.conflict("CLAIM_IN_PROGRESS", "이 주문에 처리 중인 신청이 있습니다.")
            }
            val returned = returned(earlier)
            val lines = mutableListOf<ClaimLine>()
            for (line in order.lines) {
                val left = line.delivered() - (returned[line.orderLineId] ?: 0)
                val quantity = if (requested.isEmpty()) left else requested[line.orderLineId] ?: 0
                if (quantity > left) throw ClaimException.conflict("RETURN_QUANTITY_EXCEEDED", "반품할 수 있는 수량보다 많습니다.")
                if (quantity > 0) lines += ClaimLine(line.orderLineId, line.skuId, quantity, 0)
            }
            if (!order.lines.map { it.orderLineId }.toSet().containsAll(requested.keys)) {
                throw ClaimException.invalid("주문에 없는 상품입니다.")
            }
            if (lines.isEmpty()) throw ClaimException.conflict("NOTHING_TO_RETURN", "반품할 상품이 남아 있지 않습니다.")
            return Claim(claimId, order.orderId, order.memberId, ClaimType.RETURN, reason, ClaimStatus.APPROVED, lines, order)
        }

        private fun returned(claims: List<Claim>): Map<Int, Int> =
            claims.flatMap { it.lines }.groupingBy { it.orderLineId }.fold(0) { sum, line -> sum + line.accepted }
    }
}
