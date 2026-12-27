package commerce.order.domain.model

data class Amounts(val items: Long, val discount: Long, val pointUsed: Long, val shippingFee: Long, val paid: Long) {
    companion object {
        fun of(items: Long, discount: Long, pointUsed: Long, shippingFee: Long): Amounts {
            val paid = items - discount + shippingFee - pointUsed
            if (paid < 0) throw OrderException.rule("POINT_EXCEEDS_TOTAL", "적립금이 결제할 금액보다 많습니다.")
            return Amounts(items, discount, pointUsed, shippingFee, paid)
        }
    }
}
