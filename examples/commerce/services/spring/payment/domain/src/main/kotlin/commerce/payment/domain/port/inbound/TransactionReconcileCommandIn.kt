package commerce.payment.domain.port.inbound

import java.time.Duration
import java.time.Instant

interface TransactionReconcileCommandIn {
    /** PG의 거래 내역과 결제 기록을 비교한다. 방금 처리한 거래는 grace가 지난 뒤에 비교한다. */
    fun reconcile(from: Instant, grace: Duration)
}
