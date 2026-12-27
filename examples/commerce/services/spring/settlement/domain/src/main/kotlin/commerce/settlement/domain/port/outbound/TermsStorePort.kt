package commerce.settlement.domain.port.outbound

import commerce.settlement.domain.model.Terms

interface TermsStorePort {
    fun put(terms: Terms)

    fun find(sellerId: String): List<Terms>
}
