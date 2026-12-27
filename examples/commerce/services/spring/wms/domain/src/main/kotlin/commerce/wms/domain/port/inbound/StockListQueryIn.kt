package commerce.wms.domain.port.inbound

import commerce.wms.domain.model.Line

interface StockListQueryIn {
    fun list(location: String): List<Line>
}
