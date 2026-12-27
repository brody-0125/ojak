package commerce.payment.api

import commerce.payment.domain.port.outbound.EventRecordPort
import commerce.payment.domain.port.outbound.MismatchReportPort
import commerce.payment.domain.port.outbound.PaymentEventPublishPort
import commerce.payment.domain.port.outbound.PaymentStorePort
import commerce.payment.domain.port.outbound.PgCallPort
import commerce.payment.domain.port.outbound.RefundStorePort
import commerce.payment.domain.port.outbound.TransactionRunPort
import commerce.payment.domain.service.ApprovalResolveInPortAdapter
import commerce.payment.domain.service.PaymentCancelInPortAdapter
import commerce.payment.domain.service.PaymentConfirmInPortAdapter
import commerce.payment.domain.service.PaymentCreateInPortAdapter
import commerce.payment.domain.service.PaymentGetInPortAdapter
import commerce.payment.domain.service.PaymentPartialRefundInPortAdapter
import commerce.payment.domain.service.PaymentRefundInPortAdapter
import commerce.payment.domain.service.RefundSendInPortAdapter
import commerce.payment.domain.service.TransactionReconcileInPortAdapter
import commerce.payment.domain.support.ApprovalSettlement
import commerce.payment.domain.support.RefundRegistration
import org.springframework.boot.autoconfigure.SpringBootApplication
import org.springframework.boot.runApplication
import org.springframework.context.annotation.Bean

@SpringBootApplication(scanBasePackages = ["commerce.payment"])
class PaymentApplication {
    @Bean
    fun approvalSettlement(payments: PaymentStorePort, refunds: RefundStorePort, events: PaymentEventPublishPort, tx: TransactionRunPort) =
        ApprovalSettlement(payments, refunds, events, tx)

    @Bean
    fun refundRegistration(payments: PaymentStorePort, refunds: RefundStorePort, events: PaymentEventPublishPort) =
        RefundRegistration(payments, refunds, events)

    @Bean
    fun paymentCreate(payments: PaymentStorePort, tx: TransactionRunPort) = PaymentCreateInPortAdapter(payments, tx)

    @Bean
    fun paymentConfirm(payments: PaymentStorePort, pg: PgCallPort, approvals: ApprovalSettlement, tx: TransactionRunPort) =
        PaymentConfirmInPortAdapter(payments, pg, approvals, tx)

    @Bean
    fun paymentGet(payments: PaymentStorePort) = PaymentGetInPortAdapter(payments)

    @Bean
    fun paymentCancel(
        payments: PaymentStorePort,
        refunds: RefundStorePort,
        registration: RefundRegistration,
        processed: EventRecordPort,
        tx: TransactionRunPort,
    ) = PaymentCancelInPortAdapter(payments, refunds, registration, processed, tx)

    @Bean
    fun paymentRefund(payments: PaymentStorePort, registration: RefundRegistration, processed: EventRecordPort, tx: TransactionRunPort) =
        PaymentRefundInPortAdapter(payments, registration, processed, tx)

    @Bean
    fun paymentPartialRefund(
        payments: PaymentStorePort,
        registration: RefundRegistration,
        processed: EventRecordPort,
        tx: TransactionRunPort,
    ) = PaymentPartialRefundInPortAdapter(payments, registration, processed, tx)

    @Bean
    fun approvalResolve(payments: PaymentStorePort, pg: PgCallPort, approvals: ApprovalSettlement) =
        ApprovalResolveInPortAdapter(payments, pg, approvals)

    @Bean
    fun refundSend(
        payments: PaymentStorePort,
        refunds: RefundStorePort,
        pg: PgCallPort,
        events: PaymentEventPublishPort,
        tx: TransactionRunPort,
    ) = RefundSendInPortAdapter(payments, refunds, pg, events, tx)

    @Bean
    fun transactionReconcile(payments: PaymentStorePort, refunds: RefundStorePort, pg: PgCallPort, mismatches: MismatchReportPort) =
        TransactionReconcileInPortAdapter(payments, refunds, pg, mismatches)
}

fun main(args: Array<String>) {
    runApplication<PaymentApplication>(*args)
}
