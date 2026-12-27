package commerce.wms.domain.service

import commerce.wms.domain.model.Inbound
import commerce.wms.domain.model.InboundStatus
import commerce.wms.domain.model.Line
import commerce.wms.domain.model.Locations
import commerce.wms.domain.model.Task
import commerce.wms.domain.model.TaskType
import commerce.wms.domain.port.inbound.InboundCreateCommandIn
import commerce.wms.domain.port.outbound.InboundStorePort
import commerce.wms.domain.port.outbound.TaskStorePort
import commerce.wms.domain.port.outbound.TransactionRunPort
import commerce.wms.domain.support.TaskLineBuilder
import java.time.Instant
import java.util.UUID

class InboundCreateInPortAdapter(
    private val inbounds: InboundStorePort,
    private val tasks: TaskStorePort,
    private val taskLines: TaskLineBuilder,
    private val tx: TransactionRunPort,
) : InboundCreateCommandIn {

    override fun create(requestId: String, lines: List<Line>, expectedAt: Instant): Inbound {
        // 같은 요청은 항상 같은 ID가 되므로 다시 보내도 입고는 하나만 생긴다.
        val id = "ibo_" + UUID.nameUUIDFromBytes(requestId.toByteArray()).toString().replace("-", "")
        val inbound = Inbound(id, InboundStatus.EXPECTED, lines, expectedAt)
        return tx.run {
            if (!inbounds.insert(inbound)) return@run inbounds.find(id)!!
            tasks.insert(Task.ready(TaskType.RECEIVE, id, taskLines.build(lines) { Locations.RECEIVING }))
            inbound
        }
    }
}
