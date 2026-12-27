package commerce.settlement.domain.port.outbound

interface TransactionRunPort {
    fun <T> run(work: () -> T): T
}
