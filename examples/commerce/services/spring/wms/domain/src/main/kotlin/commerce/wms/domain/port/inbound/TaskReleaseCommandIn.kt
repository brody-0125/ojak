package commerce.wms.domain.port.inbound

interface TaskReleaseCommandIn {
    fun release(worker: String, taskId: String)
}
