package commerce.settlement.api

import commerce.settlement.domain.port.outbound.EventRecordPort
import commerce.settlement.domain.port.outbound.SaleStorePort
import commerce.settlement.domain.port.outbound.SellerLockPort
import commerce.settlement.domain.port.outbound.StatementStorePort
import commerce.settlement.domain.port.outbound.TermsStorePort
import commerce.settlement.domain.port.outbound.TransactionRunPort
import commerce.settlement.domain.service.SaleRecordInPortAdapter
import commerce.settlement.domain.service.SettlementRunInPortAdapter
import commerce.settlement.domain.service.StatementGetInPortAdapter
import commerce.settlement.domain.service.StatementListInPortAdapter
import commerce.settlement.domain.service.TermsPutInPortAdapter
import commerce.settlement.domain.service.WeeklySettlementRunInPortAdapter
import commerce.settlement.domain.support.SettlementBatch
import java.time.Clock
import org.springframework.boot.autoconfigure.SpringBootApplication
import org.springframework.boot.runApplication
import org.springframework.context.annotation.Bean

/** 서버 구동과 조립. domain은 Spring을 모르므로 여기서 빈으로 만든다. */
@SpringBootApplication(scanBasePackages = ["commerce.settlement"])
class SettlementApplication {
    @Bean
    fun clock(): Clock = Clock.systemUTC()

    @Bean
    fun settlementBatch(
        lock: SellerLockPort,
        sales: SaleStorePort,
        terms: TermsStorePort,
        statements: StatementStorePort,
        tx: TransactionRunPort,
        clock: Clock,
    ) = SettlementBatch(lock, sales, terms, statements, tx, clock)

    @Bean
    fun saleRecord(sales: SaleStorePort, processed: EventRecordPort, tx: TransactionRunPort) =
        SaleRecordInPortAdapter(sales, processed, tx)

    @Bean
    fun termsPut(lock: SellerLockPort, sales: SaleStorePort, terms: TermsStorePort, tx: TransactionRunPort) =
        TermsPutInPortAdapter(lock, sales, terms, tx)

    @Bean
    fun settlementRun(batch: SettlementBatch) = SettlementRunInPortAdapter(batch)

    @Bean
    fun weeklySettlementRun(batch: SettlementBatch, clock: Clock) = WeeklySettlementRunInPortAdapter(batch, clock)

    @Bean
    fun statementList(statements: StatementStorePort) = StatementListInPortAdapter(statements)

    @Bean
    fun statementGet(statements: StatementStorePort) = StatementGetInPortAdapter(statements)
}

fun main(args: Array<String>) {
    runApplication<SettlementApplication>(*args)
}
