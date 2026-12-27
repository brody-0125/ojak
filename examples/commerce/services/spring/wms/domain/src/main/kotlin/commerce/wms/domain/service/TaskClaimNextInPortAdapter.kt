package commerce.wms.domain.service

import commerce.wms.domain.model.OutboundStatus
import commerce.wms.domain.model.Task
import commerce.wms.domain.model.TaskType
import commerce.wms.domain.port.inbound.TaskClaimNextCommandIn
import commerce.wms.domain.port.outbound.OutboundStorePort
import commerce.wms.domain.port.outbound.TaskStorePort
import commerce.wms.domain.port.outbound.TransactionRunPort
import commerce.wms.domain.port.outbound.WarehouseEventPublishPort
import java.time.Instant

class TaskClaimNextInPortAdapter(
    private val tasks: TaskStorePort,
    private val outbounds: OutboundStorePort,
    private val events: WarehouseEventPublishPort,
    private val tx: TransactionRunPort,
) : TaskClaimNextCommandIn {

    override fun claimNext(worker: String, types: Set<TaskType>): Task? = tx.run {
        val now = Instant.now()
        // 응답을 받지 못한 단말이 다시 요청하면 이미 배정한 작업을 돌려준다.
        val mine = tasks.findAssigned(worker, now).firstOrNull { it.type in types }
        if (mine != null) return@run mine
        val task = tasks.lockNextAvailable(types, now) ?: return@run null
        val assigned = task.assignedTo(worker, now)
        tasks.update(assigned)
        if (task.type == TaskType.PICK) {
            val outbound = outbounds.lock(task.referenceId!!)!!
            if (outbound.status == OutboundStatus.RECEIVED) {
                outbounds.update(outbound.to(OutboundStatus.PICKING))
                events.pickingStarted(outbound)
            }
        }
        assigned
    }
}
