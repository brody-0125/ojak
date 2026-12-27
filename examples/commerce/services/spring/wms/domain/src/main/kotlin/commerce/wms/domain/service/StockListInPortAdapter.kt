package commerce.wms.domain.service

import commerce.wms.domain.model.Line
import commerce.wms.domain.model.Locations
import commerce.wms.domain.model.WmsException
import commerce.wms.domain.port.inbound.StockListQueryIn
import commerce.wms.domain.port.outbound.SkuStorePort
import commerce.wms.domain.port.outbound.StockStorePort

class StockListInPortAdapter(
    private val skus: SkuStorePort,
    private val stocks: StockStorePort,
) : StockListQueryIn {

    override fun list(location: String): List<Line> {
        if (location !in Locations.WORK_AREAS && !skus.locationExists(location)) throw WmsException.notFound("위치")
        return stocks.findAt(location)
    }
}
