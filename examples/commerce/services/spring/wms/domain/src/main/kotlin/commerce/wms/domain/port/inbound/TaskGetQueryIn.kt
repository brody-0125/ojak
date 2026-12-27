package commerce.wms.domain.port.inbound

import commerce.wms.domain.model.Task

interface TaskGetQueryIn {
    fun get(taskId: String): Task
}
