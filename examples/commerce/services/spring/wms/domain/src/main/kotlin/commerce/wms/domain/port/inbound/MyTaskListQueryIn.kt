package commerce.wms.domain.port.inbound

import commerce.wms.domain.model.Task

/** 단말의 작업. worker는 로그인한 작업자의 사번이다. */
interface MyTaskListQueryIn {
    fun list(worker: String): List<Task>
}
