package commerce.claim.domain.service

import commerce.claim.domain.port.inbound.ClaimResumeCommandIn
import commerce.claim.domain.port.outbound.ClaimStorePort
import commerce.claim.domain.support.ClaimCancellation
import java.time.Duration
import java.time.Instant

class ClaimResumeInPortAdapter(private val claims: ClaimStorePort, private val cancellation: ClaimCancellation) : ClaimResumeCommandIn {
    override fun resume() {
        claims.findUnfinishedCancels(Instant.now().minus(RESUME_AFTER)).forEach { cancellation.cancel(it) }
    }

    private companion object {
        /** 처음 요청을 처리하는 스레드와 겹치지 않도록 이만큼 지난 취소만 이어서 처리한다. */
        val RESUME_AFTER: Duration = Duration.ofSeconds(15)
    }
}
