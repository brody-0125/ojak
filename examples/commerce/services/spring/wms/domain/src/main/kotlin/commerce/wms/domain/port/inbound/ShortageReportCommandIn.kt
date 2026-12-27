package commerce.wms.domain.port.inbound

interface ShortageReportCommandIn {
    fun report(worker: String, requestId: String, taskId: String, location: String, barcode: String, missing: Int)
}
