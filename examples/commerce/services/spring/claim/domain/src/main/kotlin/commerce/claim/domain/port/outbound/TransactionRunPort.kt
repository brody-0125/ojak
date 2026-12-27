package commerce.claim.domain.port.outbound

interface TransactionRunPort {
    fun <T> run(work: () -> T): T
}
