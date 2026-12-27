package commerce.claim.api.adapter

import commerce.claim.domain.port.inbound.ClaimResumeCommandIn
import org.springframework.scheduling.annotation.Scheduled
import org.springframework.stereotype.Component

@Component
class ClaimResumer(private val claims: ClaimResumeCommandIn) {
    @Scheduled(fixedDelay = 5000)
    fun resume() = claims.resume()
}
