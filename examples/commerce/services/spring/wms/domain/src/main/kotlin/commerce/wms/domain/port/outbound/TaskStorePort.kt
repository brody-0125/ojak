package commerce.wms.domain.port.outbound

import commerce.wms.domain.model.Task
import commerce.wms.domain.model.TaskType
import java.time.Instant

interface TaskStorePort {
    fun find(taskId: String): Task?

    fun lock(taskId: String): Task?

    fun findAssigned(worker: String, now: Instant): List<Task>

    /** 배정되지 않았거나 배정이 만료된 작업 중 가장 오래된 것. 다른 단말이 잡고 있는 작업은 건너뛴다. */
    fun lockNextAvailable(types: Set<TaskType>, now: Instant): Task?

    fun lockByReference(referenceId: String, type: TaskType): Task?

    fun insert(task: Task)

    fun update(task: Task)
}
