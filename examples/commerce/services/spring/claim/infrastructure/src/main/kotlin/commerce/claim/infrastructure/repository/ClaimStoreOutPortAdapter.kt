package commerce.claim.infrastructure.repository

import commerce.claim.domain.model.Claim
import commerce.claim.domain.model.ClaimStatus
import commerce.claim.domain.model.ClaimType
import commerce.claim.domain.model.StoredClaim
import commerce.claim.domain.port.outbound.ClaimStorePort
import commerce.claim.infrastructure.jooq.tables.references.CLAIMS
import java.time.Instant
import java.time.ZoneOffset
import org.jooq.DSLContext
import org.jooq.JSONB
import org.jooq.impl.DSL
import org.springframework.stereotype.Repository
import tools.jackson.databind.json.JsonMapper

/** 신청 전체는 doc에 JSON으로 두고, 조회 조건에 쓰는 값만 열로 뺀다. */
@Repository
class ClaimStoreOutPortAdapter(private val db: DSLContext, private val json: JsonMapper) : ClaimStorePort {
    override fun find(claimId: String): Claim? =
        db.select(CLAIMS.DOC).from(CLAIMS).where(CLAIMS.CLAIM_ID.eq(claimId)).fetchOne { read(it.value1()!!) }

    override fun lock(claimId: String): Claim? =
        db.select(CLAIMS.DOC).from(CLAIMS).where(CLAIMS.CLAIM_ID.eq(claimId)).forUpdate().fetchOne { read(it.value1()!!) }

    override fun findByKey(memberId: String, idempotencyKey: String): StoredClaim? =
        db.select(CLAIMS.DOC, CLAIMS.REQUEST)
            .from(CLAIMS)
            .where(CLAIMS.MEMBER_ID.eq(memberId), CLAIMS.IDEM_KEY.eq(idempotencyKey))
            .fetchOne { StoredClaim(read(it.value1()!!), it.value2()!!) }

    override fun lockOrder(orderId: String) {
        db.select(DSL.field("pg_advisory_xact_lock(hashtextextended({0}, 0))", Any::class.java, DSL.value("claims:$orderId")))
            .fetch()
    }

    override fun findByOrder(orderId: String): List<Claim> =
        db.select(CLAIMS.DOC)
            .from(CLAIMS)
            .where(CLAIMS.ORDER_ID.eq(orderId))
            .orderBy(CLAIMS.CREATED_AT)
            .fetch { read(it.value1()!!) }

    override fun insert(claim: Claim, idempotencyKey: String, request: String): Boolean =
        db.insertInto(CLAIMS)
            .set(CLAIMS.CLAIM_ID, claim.claimId)
            .set(CLAIMS.ORDER_ID, claim.orderId)
            .set(CLAIMS.MEMBER_ID, claim.memberId)
            .set(CLAIMS.TYPE, claim.type.name)
            .set(CLAIMS.STATUS, claim.status.name)
            .set(CLAIMS.IDEM_KEY, idempotencyKey)
            .set(CLAIMS.REQUEST, request)
            .set(CLAIMS.DOC, write(claim))
            .onConflictDoNothing()
            .execute() == 1

    override fun update(claim: Claim) {
        db.update(CLAIMS)
            .set(CLAIMS.STATUS, claim.status.name)
            .set(CLAIMS.DOC, write(claim))
            .where(CLAIMS.CLAIM_ID.eq(claim.claimId))
            .execute()
    }

    override fun findUnfinishedCancels(time: Instant): List<Claim> =
        db.select(CLAIMS.DOC)
            .from(CLAIMS)
            .where(
                CLAIMS.TYPE.eq(ClaimType.CANCEL.name),
                CLAIMS.STATUS.eq(ClaimStatus.REQUESTED.name),
                CLAIMS.CREATED_AT.lt(time.atOffset(ZoneOffset.UTC)),
            )
            .orderBy(CLAIMS.CREATED_AT)
            .limit(100)
            .fetch { read(it.value1()!!) }

    private fun write(claim: Claim): JSONB = JSONB.valueOf(json.writeValueAsString(claim))

    private fun read(doc: JSONB): Claim = json.readValue(doc.data(), Claim::class.java)
}
