package commerce.wms.domain.service

import commerce.wms.domain.model.Line
import commerce.wms.domain.model.Outbound
import commerce.wms.domain.model.Task
import commerce.wms.domain.model.TaskType
import commerce.wms.domain.port.inbound.OutboundCreateCommandIn
import commerce.wms.domain.port.outbound.EventRecordPort
import commerce.wms.domain.port.outbound.OutboundStorePort
import commerce.wms.domain.port.outbound.TaskStorePort
import commerce.wms.domain.port.outbound.TransactionRunPort
import commerce.wms.domain.support.TaskLineBuilder
import java.util.UUID

class OutboundCreateInPortAdapter(
    private val outbounds: OutboundStorePort,
    private val tasks: TaskStorePort,
    private val taskLines: TaskLineBuilder,
    private val processed: EventRecordPort,
    private val tx: TransactionRunPort,
) : OutboundCreateCommandIn {

    override fun create(eventId: String, orderId: String, lines: List<Line>) {
        tx.run {
            if (!processed.markFirst(eventId)) return@run
            outbounds.lockOrder(orderId)
            if (outbounds.isCancelled(orderId) || outbounds.findByOrder(orderId) != null) return@run
            val id = "obo_" + UUID.randomUUID().toString().replace("-", "")
            val outbound = Outbound.received(id, orderId, lines)
            outbounds.insert(outbound)
            tasks.insert(Task.ready(TaskType.PICK, id, taskLines.build(lines) { it.homeLocation }))
        }
    }
}
