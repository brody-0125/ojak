package commerce.settlement.infrastructure.repository

import commerce.settlement.domain.port.outbound.EventRecordPort
import commerce.support.ProcessedEvents
import org.springframework.stereotype.Component

@Component
class EventRecordOutPortAdapter(private val processed: ProcessedEvents) : EventRecordPort {
    override fun markFirst(eventId: String): Boolean = processed.markFirst(eventId)
}
