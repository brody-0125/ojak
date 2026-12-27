package commerce.wms.domain.port.inbound

import commerce.wms.domain.model.Grade

interface ReturnInspectCommandIn {
    fun inspect(worker: String, requestId: String, taskId: String, barcode: String, grade: Grade, quantity: Int)
}
