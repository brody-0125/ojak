package commerce.wms.domain.service

import commerce.wms.domain.model.Task
import commerce.wms.domain.port.inbound.MyTaskListQueryIn
import commerce.wms.domain.port.outbound.TaskStorePort
import java.time.Instant

class MyTaskListInPortAdapter(
    private val tasks: TaskStorePort,
) : MyTaskListQueryIn {
    override fun list(worker: String): List<Task> = tasks.findAssigned(worker, Instant.now())
}
