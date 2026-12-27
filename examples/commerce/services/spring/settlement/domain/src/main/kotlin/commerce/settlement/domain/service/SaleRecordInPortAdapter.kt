package commerce.settlement.domain.service

import commerce.settlement.domain.model.Sale
import commerce.settlement.domain.port.inbound.SaleRecordCommandIn
import commerce.settlement.domain.port.outbound.EventRecordPort
import commerce.settlement.domain.port.outbound.SaleStorePort
import commerce.settlement.domain.port.outbound.TransactionRunPort

class SaleRecordInPortAdapter(
    private val store: SaleStorePort,
    private val processed: EventRecordPort,
    private val tx: TransactionRunPort,
) : SaleRecordCommandIn {
    override fun record(eventId: String, sales: List<Sale>) {
        tx.run {
            if (processed.markFirst(eventId)) sales.forEach(store::add)
        }
    }
}
