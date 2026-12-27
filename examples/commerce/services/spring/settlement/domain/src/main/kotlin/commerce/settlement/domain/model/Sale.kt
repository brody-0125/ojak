package commerce.settlement.domain.model

import java.time.Instant

/**
 * 구매 확정한 입점 셀러의 상품. 주문 상품 한 줄이 판매 하나다.
 *
 * @property amount 할인하기 전의 판매 금액
 */
data class Sale(
    val orderId: String,
    val orderLineId: Int,
    val sellerId: String,
    val skuId: String,
    val quantity: Int,
    val amount: Long,
    val platformDiscount: Long,
    val sellerDiscount: Long,
    val completedAt: Instant,
)
