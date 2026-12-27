package commerce.order.domain.port.outbound

import commerce.order.domain.model.OrderLine
import commerce.order.domain.model.Quote

interface QuoteCalculatePort {
    /** 이미 쓴 쿠폰은 할인 없이 계산한다. 쓸 수 있는 쿠폰인지는 예약할 때 확인한다. */
    fun quote(lines: List<OrderLine>, couponIds: List<String>): Quote
}
