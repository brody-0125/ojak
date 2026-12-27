package commerce.order.domain.port.outbound

import commerce.order.domain.model.CouponHold
import commerce.order.domain.model.OrderLine

/** 쿠폰과 적립금 예약 */
interface BenefitHoldPort {
    fun holdCoupons(orderId: String, memberId: String, couponIds: List<String>, lines: List<OrderLine>): CouponHold

    fun releaseCoupons(holdId: String)

    fun holdPoints(orderId: String, memberId: String, amount: Long): String

    fun releasePoints(holdId: String)
}
