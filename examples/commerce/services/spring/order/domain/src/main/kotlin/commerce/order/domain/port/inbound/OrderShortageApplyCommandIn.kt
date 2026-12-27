package commerce.order.domain.port.inbound

/** continues가 true면 결품만 취소하고 나머지는 계속 출고한다. */
interface OrderShortageApplyCommandIn {
    fun apply(eventId: String, orderId: String, missing: Map<String, Int>, continues: Boolean)
}
