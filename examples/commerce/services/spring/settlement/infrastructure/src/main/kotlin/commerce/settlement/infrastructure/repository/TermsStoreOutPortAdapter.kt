package commerce.settlement.infrastructure.repository

import commerce.settlement.domain.model.Terms
import commerce.settlement.domain.port.outbound.TermsStorePort
import commerce.settlement.infrastructure.jooq.tables.references.SELLER_TERMS
import org.jooq.DSLContext
import org.springframework.stereotype.Repository

@Repository
class TermsStoreOutPortAdapter(private val db: DSLContext) : TermsStorePort {
    override fun put(terms: Terms) {
        db.insertInto(SELLER_TERMS)
            .set(SELLER_TERMS.SELLER_ID, terms.sellerId)
            .set(SELLER_TERMS.EFFECTIVE_FROM, terms.effectiveFrom)
            .set(SELLER_TERMS.COMMISSION_BP, terms.commissionBasisPoints)
            .onConflict(SELLER_TERMS.SELLER_ID, SELLER_TERMS.EFFECTIVE_FROM)
            .doUpdate()
            .set(SELLER_TERMS.COMMISSION_BP, terms.commissionBasisPoints)
            .execute()
    }

    override fun find(sellerId: String): List<Terms> =
        db.selectFrom(SELLER_TERMS)
            .where(SELLER_TERMS.SELLER_ID.eq(sellerId))
            .fetch { Terms(sellerId, it.effectiveFrom!!, it.commissionBp!!) }
}
