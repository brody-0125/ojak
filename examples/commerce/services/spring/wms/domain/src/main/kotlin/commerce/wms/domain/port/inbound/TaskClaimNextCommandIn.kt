package commerce.wms.domain.port.inbound

import commerce.wms.domain.model.Task
import commerce.wms.domain.model.TaskType

interface TaskClaimNextCommandIn {
    fun claimNext(worker: String, types: Set<TaskType>): Task?
}
