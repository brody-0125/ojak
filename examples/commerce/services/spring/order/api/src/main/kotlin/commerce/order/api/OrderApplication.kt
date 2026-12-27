package commerce.order.api

import commerce.order.domain.port.outbound.AddressLoadPort
import commerce.order.domain.port.outbound.BenefitHoldPort
import commerce.order.domain.port.outbound.EventRecordPort
import commerce.order.domain.port.outbound.OrderEventPublishPort
import commerce.order.domain.port.outbound.OrderStorePort
import commerce.order.domain.port.outbound.PaymentCreatePort
import commerce.order.domain.port.outbound.QuoteCalculatePort
import commerce.order.domain.port.outbound.SkuLoadPort
import commerce.order.domain.port.outbound.StockReservePort
import commerce.order.domain.port.outbound.TransactionRunPort
import commerce.order.domain.service.OrderCancelInPortAdapter
import commerce.order.domain.service.OrderReturnHoldInPortAdapter
import commerce.order.domain.service.OrderReturnReleaseInPortAdapter
import commerce.order.domain.service.OrderClaimCloseInPortAdapter
import commerce.order.domain.service.OrderClaimOpenInPortAdapter
import commerce.order.domain.service.OrderCompleteInPortAdapter
import commerce.order.domain.service.OrderCreateInPortAdapter
import commerce.order.domain.service.OrderDeliverInPortAdapter
import commerce.order.domain.service.OrderDeliveryStatusChangeInPortAdapter
import commerce.order.domain.service.OrderGetInPortAdapter
import commerce.order.domain.service.OrderListInPortAdapter
import commerce.order.domain.service.OrderPayInPortAdapter
import commerce.order.domain.service.OrderPrepareInPortAdapter
import commerce.order.domain.service.OrderShipInPortAdapter
import commerce.order.domain.service.OrderShortageApplyInPortAdapter
import commerce.order.domain.service.OrderSweepInPortAdapter
import commerce.order.domain.support.OrderEventTransition
import commerce.order.domain.support.OrderTransition
import org.springframework.boot.autoconfigure.SpringBootApplication
import org.springframework.boot.runApplication
import org.springframework.context.annotation.Bean

/** 서버 구동과 조립. domain은 Spring을 모르므로 여기서 빈으로 만든다. */
@SpringBootApplication(scanBasePackages = ["commerce.order"])
class OrderApplication {
    @Bean
    fun orderTransition(orders: OrderStorePort, events: OrderEventPublishPort, tx: TransactionRunPort) = OrderTransition(orders, events, tx)

    @Bean
    fun orderEventTransition(orders: OrderTransition, processed: EventRecordPort, tx: TransactionRunPort) =
        OrderEventTransition(orders, processed, tx)

    @Bean
    fun orderCreate(
        orders: OrderStorePort,
        skus: SkuLoadPort,
        quotes: QuoteCalculatePort,
        addresses: AddressLoadPort,
        stock: StockReservePort,
        benefits: BenefitHoldPort,
        payments: PaymentCreatePort,
        tx: TransactionRunPort,
    ) = OrderCreateInPortAdapter(orders, skus, quotes, addresses, stock, benefits, payments, tx)

    @Bean
    fun orderGet(orders: OrderStorePort) = OrderGetInPortAdapter(orders)

    @Bean
    fun orderList(orders: OrderStorePort) = OrderListInPortAdapter(orders)

    @Bean
    fun orderComplete(orders: OrderTransition) = OrderCompleteInPortAdapter(orders)

    @Bean
    fun orderCancel(orders: OrderTransition) = OrderCancelInPortAdapter(orders)

    @Bean
    fun orderReturnHold(orders: OrderTransition) = OrderReturnHoldInPortAdapter(orders)

    @Bean
    fun orderReturnRelease(orders: OrderTransition) = OrderReturnReleaseInPortAdapter(orders)

    @Bean
    fun orderSweep(orders: OrderStorePort, transition: OrderTransition) = OrderSweepInPortAdapter(orders, transition)

    @Bean
    fun orderPay(orders: OrderEventTransition) = OrderPayInPortAdapter(orders)

    @Bean
    fun orderPrepare(orders: OrderEventTransition) = OrderPrepareInPortAdapter(orders)

    @Bean
    fun orderShortageApply(orders: OrderEventTransition) = OrderShortageApplyInPortAdapter(orders)

    @Bean
    fun orderShip(orders: OrderEventTransition) = OrderShipInPortAdapter(orders)

    @Bean
    fun orderDeliveryStatusChange(orders: OrderEventTransition) = OrderDeliveryStatusChangeInPortAdapter(orders)

    @Bean
    fun orderDeliver(orders: OrderEventTransition) = OrderDeliverInPortAdapter(orders)

    @Bean
    fun orderClaimOpen(orders: OrderEventTransition) = OrderClaimOpenInPortAdapter(orders)

    @Bean
    fun orderClaimClose(orders: OrderEventTransition) = OrderClaimCloseInPortAdapter(orders)
}

fun main(args: Array<String>) {
    runApplication<OrderApplication>(*args)
}
