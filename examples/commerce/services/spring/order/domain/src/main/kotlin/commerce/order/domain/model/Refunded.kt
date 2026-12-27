package commerce.order.domain.model

/** 취소로 돌려주기로 한 금액의 합계 */
data class Refunded(val payment: Long, val point: Long) {
    companion object {
        val NONE = Refunded(0, 0)
    }
}
