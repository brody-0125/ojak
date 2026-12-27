package commerce.wms.domain.port.inbound

import commerce.wms.domain.model.Task

interface TaskCompleteCommandIn {
    fun complete(worker: String, taskId: String): Task
}
