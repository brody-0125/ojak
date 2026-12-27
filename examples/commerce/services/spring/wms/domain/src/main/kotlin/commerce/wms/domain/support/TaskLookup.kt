package commerce.wms.domain.support

import commerce.wms.domain.model.Task
import commerce.wms.domain.model.WmsException
import commerce.wms.domain.port.outbound.TaskStorePort

internal fun TaskStorePort.lockOrThrow(taskId: String): Task = lock(taskId) ?: throw WmsException.notFound("작업")
