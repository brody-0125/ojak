package commerce.claim.domain.model

/** 카드로 받은 돈부터 돌려주고 모자라면 적립금으로 돌려준다. */
data class Refund(val payment: Long, val point: Long) {
    internal fun minus(before: Refund) = Refund(payment - before.payment, point - before.point)
}
