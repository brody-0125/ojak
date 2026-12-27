package commerce.claim.api

import commerce.claim.domain.port.outbound.ClaimEventPublishPort
import commerce.claim.domain.port.outbound.ClaimStorePort
import commerce.claim.domain.port.outbound.EventRecordPort
import commerce.claim.domain.port.outbound.OrderCancelPort
import commerce.claim.domain.port.outbound.OrderLoadPort
import commerce.claim.domain.port.outbound.OrderReturnHoldPort
import commerce.claim.domain.port.outbound.OutboundCancelPort
import commerce.claim.domain.port.outbound.TransactionRunPort
import commerce.claim.domain.service.ClaimCompleteInPortAdapter
import commerce.claim.domain.service.ClaimCreateInPortAdapter
import commerce.claim.domain.service.ClaimGetInPortAdapter
import commerce.claim.domain.service.ClaimInspectInPortAdapter
import commerce.claim.domain.service.ClaimResumeInPortAdapter
import commerce.claim.domain.support.ClaimCancellation
import org.springframework.boot.autoconfigure.SpringBootApplication
import org.springframework.boot.runApplication
import org.springframework.context.annotation.Bean

/** 서버 구동과 조립. domain은 Spring을 모르므로 여기서 빈으로 만든다. */
@SpringBootApplication(scanBasePackages = ["commerce.claim"])
class ClaimApplication {
    @Bean
    fun claimCancellation(claims: ClaimStorePort, outbound: OutboundCancelPort, orders: OrderCancelPort, tx: TransactionRunPort) =
        ClaimCancellation(claims, outbound, orders, tx)

    @Bean
    fun claimCreate(
        claims: ClaimStorePort,
        orders: OrderLoadPort,
        events: ClaimEventPublishPort,
        cancellation: ClaimCancellation,
        tx: TransactionRunPort,
        returns: OrderReturnHoldPort,
    ) = ClaimCreateInPortAdapter(claims, orders, events, cancellation, tx, returns)

    @Bean
    fun claimGet(claims: ClaimStorePort) = ClaimGetInPortAdapter(claims)

    @Bean
    fun claimResume(claims: ClaimStorePort, cancellation: ClaimCancellation) = ClaimResumeInPortAdapter(claims, cancellation)

    @Bean
    fun claimInspect(claims: ClaimStorePort, events: ClaimEventPublishPort, processed: EventRecordPort, tx: TransactionRunPort) =
        ClaimInspectInPortAdapter(claims, events, processed, tx)

    @Bean
    fun claimComplete(claims: ClaimStorePort, events: ClaimEventPublishPort, processed: EventRecordPort, tx: TransactionRunPort) =
        ClaimCompleteInPortAdapter(claims, events, processed, tx)
}

fun main(args: Array<String>) {
    runApplication<ClaimApplication>(*args)
}
