package commerce.settlement.infrastructure.repository

import commerce.settlement.domain.port.outbound.SellerLockPort
import org.jooq.DSLContext
import org.jooq.impl.DSL
import org.springframework.stereotype.Repository

@Repository
class SellerLockOutPortAdapter(private val db: DSLContext) : SellerLockPort {
    override fun lock(sellerId: String) {
        db.select(DSL.field("pg_advisory_xact_lock(hashtextextended({0}, 0))", Any::class.java, DSL.value("settlement:$sellerId")))
            .fetch()
    }
}
