package commerce.settlement.api.adapter

import commerce.settlement.domain.port.inbound.WeeklySettlementRunCommandIn
import org.slf4j.LoggerFactory
import org.springframework.scheduling.annotation.Scheduled
import org.springframework.stereotype.Component

@Component
class SettlementScheduler(private val settlement: WeeklySettlementRunCommandIn) {
    @Scheduled(cron = "\${settlement.cron}", zone = "Asia/Seoul")
    fun run() {
        val run = settlement.run()
        if (run.waitingForTerms.isEmpty() && run.failed.isEmpty()) {
            LOG.info("주간 정산: {}", run)
        } else {
            LOG.warn("정산하지 못한 셀러가 있음: {}", run)
        }
    }

    private companion object {
        val LOG = LoggerFactory.getLogger(SettlementScheduler::class.java)
    }
}
