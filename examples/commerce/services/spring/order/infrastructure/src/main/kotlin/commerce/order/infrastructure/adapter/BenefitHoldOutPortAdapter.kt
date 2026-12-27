package commerce.order.infrastructure.adapter

import commerce.order.domain.model.CouponDiscount
import commerce.order.domain.model.CouponHold
import commerce.order.domain.model.OrderLine
import commerce.order.domain.port.outbound.BenefitHoldPort
import commerce.order.infrastructure.client.point.generated.apis.PointApi
import commerce.order.infrastructure.client.point.generated.models.PointHoldRequest
import commerce.order.infrastructure.client.promotion.generated.apis.PromotionApi
import commerce.order.infrastructure.client.promotion.generated.models.CouponHoldRequest
import org.springframework.stereotype.Component

@Component
class BenefitHoldOutPortAdapter(private val promotion: PromotionApi, private val point: PointApi) : BenefitHoldPort {
    override fun holdCoupons(orderId: String, memberId: String, couponIds: List<String>, lines: List<OrderLine>): CouponHold {
        val request = CouponHoldRequest(orderId = orderId, memberId = memberId, couponIds = couponIds, lines = quoteLines(lines))
        val hold = remote("promotion") { promotion.holdCoupon(orderId, request) }
        return CouponHold(hold.holdId, requireNotNull(hold.lines).associate { it.skuId to CouponDiscount(it.discount, it.sellerDiscount) })
    }

    override fun releaseCoupons(holdId: String) = remote("promotion") { promotion.releaseCouponHold(holdId) }

    override fun holdPoints(orderId: String, memberId: String, amount: Long): String {
        val request = PointHoldRequest(orderId = orderId, memberId = memberId, amount = amount)
        return remote("point") { point.holdPoints(orderId, request) }.holdId
    }

    override fun releasePoints(holdId: String) = remote("point") { point.releasePointHold(holdId) }
}
