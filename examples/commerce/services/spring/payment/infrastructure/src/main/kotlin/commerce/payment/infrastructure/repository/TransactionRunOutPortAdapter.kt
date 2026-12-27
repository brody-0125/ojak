package commerce.payment.infrastructure.repository

import commerce.payment.domain.port.outbound.TransactionRunPort
import org.springframework.stereotype.Component
import org.springframework.transaction.support.TransactionTemplate

@Component
class TransactionRunOutPortAdapter(private val template: TransactionTemplate) : TransactionRunPort {
    @Suppress("UNCHECKED_CAST")
    override fun <T> run(work: () -> T): T = template.execute { work() } as T
}
