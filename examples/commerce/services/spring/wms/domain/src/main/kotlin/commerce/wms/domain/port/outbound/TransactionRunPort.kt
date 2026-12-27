package commerce.wms.domain.port.outbound

interface TransactionRunPort {
    fun <T> run(work: () -> T): T
}
