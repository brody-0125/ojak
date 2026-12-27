package commerce.settlement.domain.service

import commerce.settlement.domain.model.SettlementException
import commerce.settlement.domain.model.Terms
import commerce.settlement.domain.model.Week
import commerce.settlement.domain.port.inbound.TermsPutCommandIn
import commerce.settlement.domain.port.outbound.SaleStorePort
import commerce.settlement.domain.port.outbound.SellerLockPort
import commerce.settlement.domain.port.outbound.TermsStorePort
import commerce.settlement.domain.port.outbound.TransactionRunPort

class TermsPutInPortAdapter(
    private val lock: SellerLockPort,
    private val sales: SaleStorePort,
    private val store: TermsStorePort,
    private val tx: TransactionRunPort,
) : TermsPutCommandIn {
    override fun put(terms: Terms): Terms = tx.run {
        lock.lock(terms.sellerId)
        if (terms in store.find(terms.sellerId)) return@run terms
        if (sales.hasSettledSince(terms.sellerId, Week.startOf(terms.effectiveFrom))) {
            throw SettlementException.conflict(
                "TERMS_SETTLED",
                "이미 정산한 판매에 적용되는 수수료율은 바꿀 수 없습니다. 더 늦은 날짜로 등록하세요.",
            )
        }
        store.put(terms)
        terms
    }
}
