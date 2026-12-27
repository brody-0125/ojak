package commerce.wms.domain.service

import commerce.wms.domain.model.Task
import commerce.wms.domain.model.WmsException
import commerce.wms.domain.port.inbound.TaskGetQueryIn
import commerce.wms.domain.port.outbound.TaskStorePort

class TaskGetInPortAdapter(
    private val tasks: TaskStorePort,
) : TaskGetQueryIn {
    override fun get(taskId: String): Task = tasks.find(taskId) ?: throw WmsException.notFound("작업")
}
