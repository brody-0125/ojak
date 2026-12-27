package commerce.settlement.domain.port.outbound

import commerce.settlement.domain.model.Sale
import java.time.Instant

interface SaleStorePort {
    /** 이미 저장한 판매는 무시한다. */
    fun add(sale: Sale)

    /** time부터 구매 확정한 판매 가운데 정산한 것이 있는지 */
    fun hasSettledSince(sellerId: String, time: Instant): Boolean

    /** time 전에 구매 확정했고 아직 정산하지 않은 판매가 있는 셀러 */
    fun findSellersToSettle(time: Instant): List<String>

    fun findUnsettled(sellerId: String, before: Instant): List<Sale>
}
