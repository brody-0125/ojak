package commerce.wms.domain.service

import commerce.wms.domain.model.TaskStatus
import commerce.wms.domain.port.inbound.TaskReleaseCommandIn
import commerce.wms.domain.port.outbound.TaskStorePort
import commerce.wms.domain.port.outbound.TransactionRunPort
import commerce.wms.domain.support.lockOrThrow
import java.time.Instant

class TaskReleaseInPortAdapter(
    private val tasks: TaskStorePort,
    private val tx: TransactionRunPort,
) : TaskReleaseCommandIn {

    override fun release(worker: String, taskId: String) {
        tx.run {
            val task = tasks.lockOrThrow(taskId)
            if (task.status == TaskStatus.READY) return@run
            task.requireAssignedTo(worker, Instant.now())
            tasks.update(task.released())
        }
    }
}
