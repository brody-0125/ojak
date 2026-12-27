package commerce.wms.infrastructure.repository

import commerce.support.ProcessedEvents
import commerce.wms.domain.port.outbound.EventRecordPort
import org.springframework.stereotype.Component

@Component
class EventRecordOutPortAdapter(private val processed: ProcessedEvents) : EventRecordPort {
    override fun markFirst(eventId: String): Boolean = processed.markFirst(eventId)
}
