package commerce.wms.api

import commerce.wms.domain.port.outbound.DeviceTokenIssuePort
import commerce.wms.domain.port.outbound.EventRecordPort
import commerce.wms.domain.port.outbound.InboundStorePort
import commerce.wms.domain.port.outbound.LabelIssuePort
import commerce.wms.domain.port.outbound.OutboundStorePort
import commerce.wms.domain.port.outbound.RequestRecordPort
import commerce.wms.domain.port.outbound.ReturnStorePort
import commerce.wms.domain.port.outbound.ScanStorePort
import commerce.wms.domain.port.outbound.SessionStorePort
import commerce.wms.domain.port.outbound.SkuStorePort
import commerce.wms.domain.port.outbound.StockStorePort
import commerce.wms.domain.port.outbound.TaskStorePort
import commerce.wms.domain.port.outbound.TransactionRunPort
import commerce.wms.domain.port.outbound.WarehouseEventPublishPort
import commerce.wms.domain.service.DeviceLoginInPortAdapter
import commerce.wms.domain.service.InboundCreateInPortAdapter
import commerce.wms.domain.service.MyTaskListInPortAdapter
import commerce.wms.domain.service.OutboundCancelInPortAdapter
import commerce.wms.domain.service.OutboundCreateInPortAdapter
import commerce.wms.domain.service.OutboundGetInPortAdapter
import commerce.wms.domain.service.OutboundPackInPortAdapter
import commerce.wms.domain.service.PackageShipInPortAdapter
import commerce.wms.domain.service.ReturnInspectInPortAdapter
import commerce.wms.domain.service.ReturnReceiveInPortAdapter
import commerce.wms.domain.service.ScanBatchSubmitInPortAdapter
import commerce.wms.domain.service.SessionGetInPortAdapter
import commerce.wms.domain.service.ShortageReportInPortAdapter
import commerce.wms.domain.service.SkuGetInPortAdapter
import commerce.wms.domain.service.SkuSaveInPortAdapter
import commerce.wms.domain.service.StockListInPortAdapter
import commerce.wms.domain.service.TaskClaimNextInPortAdapter
import commerce.wms.domain.service.TaskCompleteInPortAdapter
import commerce.wms.domain.service.TaskGetInPortAdapter
import commerce.wms.domain.service.TaskReleaseInPortAdapter
import commerce.wms.domain.service.TaskScanInPortAdapter
import commerce.wms.domain.support.ScanRecorder
import commerce.wms.domain.support.TaskLineBuilder
import org.springframework.boot.autoconfigure.SpringBootApplication
import org.springframework.boot.runApplication
import org.springframework.context.annotation.Bean

/** 서버 구동과 조립. domain은 Spring을 모르므로 여기서 빈으로 만든다. */
@SpringBootApplication(scanBasePackages = ["commerce.wms"])
class WmsApplication {
    @Bean
    fun scanRecorder(
        tasks: TaskStorePort,
        stocks: StockStorePort,
        scans: ScanStorePort,
        tx: TransactionRunPort,
    ) = ScanRecorder(tasks, stocks, scans, tx)

    @Bean
    fun taskLineBuilder(skus: SkuStorePort) = TaskLineBuilder(skus)

    @Bean
    fun myTaskList(tasks: TaskStorePort) = MyTaskListInPortAdapter(tasks)

    @Bean
    fun taskGet(tasks: TaskStorePort) = TaskGetInPortAdapter(tasks)

    @Bean
    fun taskClaimNext(
        tasks: TaskStorePort,
        outbounds: OutboundStorePort,
        events: WarehouseEventPublishPort,
        tx: TransactionRunPort,
    ) = TaskClaimNextInPortAdapter(tasks, outbounds, events, tx)

    @Bean
    fun taskScan(recorder: ScanRecorder) = TaskScanInPortAdapter(recorder)

    @Bean
    fun scanBatchSubmit(
        tasks: TaskStorePort,
        scans: ScanStorePort,
        recorder: ScanRecorder,
        tx: TransactionRunPort,
    ) = ScanBatchSubmitInPortAdapter(tasks, scans, recorder, tx)

    @Bean
    fun shortageReport(
        tasks: TaskStorePort,
        outbounds: OutboundStorePort,
        stocks: StockStorePort,
        requests: RequestRecordPort,
        events: WarehouseEventPublishPort,
        tx: TransactionRunPort,
    ) = ShortageReportInPortAdapter(tasks, outbounds, stocks, requests, events, tx)

    @Bean
    fun returnInspect(
        tasks: TaskStorePort,
        returns: ReturnStorePort,
        requests: RequestRecordPort,
        tx: TransactionRunPort,
    ) = ReturnInspectInPortAdapter(tasks, returns, requests, tx)

    @Bean
    fun taskComplete(
        tasks: TaskStorePort,
        outbounds: OutboundStorePort,
        skus: SkuStorePort,
        stocks: StockStorePort,
        inbounds: InboundStorePort,
        returns: ReturnStorePort,
        events: WarehouseEventPublishPort,
        tx: TransactionRunPort,
    ) = TaskCompleteInPortAdapter(tasks, outbounds, skus, stocks, inbounds, returns, events, tx)

    @Bean
    fun taskRelease(tasks: TaskStorePort, tx: TransactionRunPort) = TaskReleaseInPortAdapter(tasks, tx)

    @Bean
    fun outboundPack(
        outbounds: OutboundStorePort,
        tasks: TaskStorePort,
        labels: LabelIssuePort,
        events: WarehouseEventPublishPort,
        tx: TransactionRunPort,
    ) = OutboundPackInPortAdapter(outbounds, tasks, labels, events, tx)

    @Bean
    fun packageShip(
        outbounds: OutboundStorePort,
        events: WarehouseEventPublishPort,
        tx: TransactionRunPort,
    ) = PackageShipInPortAdapter(outbounds, events, tx)

    @Bean
    fun outboundGet(outbounds: OutboundStorePort) = OutboundGetInPortAdapter(outbounds)

    @Bean
    fun outboundCancel(
        outbounds: OutboundStorePort,
        tasks: TaskStorePort,
        tx: TransactionRunPort,
    ) = OutboundCancelInPortAdapter(outbounds, tasks, tx)

    @Bean
    fun deviceLogin(tokens: DeviceTokenIssuePort, sessions: SessionStorePort) = DeviceLoginInPortAdapter(tokens, sessions)

    @Bean
    fun sessionGet(sessions: SessionStorePort) = SessionGetInPortAdapter(sessions)

    @Bean
    fun stockList(skus: SkuStorePort, stocks: StockStorePort) = StockListInPortAdapter(skus, stocks)

    @Bean
    fun skuGet(skus: SkuStorePort) = SkuGetInPortAdapter(skus)

    @Bean
    fun inboundCreate(
        inbounds: InboundStorePort,
        tasks: TaskStorePort,
        taskLines: TaskLineBuilder,
        tx: TransactionRunPort,
    ) = InboundCreateInPortAdapter(inbounds, tasks, taskLines, tx)

    @Bean
    fun skuSave(
        skus: SkuStorePort,
        processed: EventRecordPort,
        tx: TransactionRunPort,
    ) = SkuSaveInPortAdapter(skus, processed, tx)

    @Bean
    fun outboundCreate(
        outbounds: OutboundStorePort,
        tasks: TaskStorePort,
        taskLines: TaskLineBuilder,
        processed: EventRecordPort,
        tx: TransactionRunPort,
    ) = OutboundCreateInPortAdapter(outbounds, tasks, taskLines, processed, tx)

    @Bean
    fun returnReceive(
        returns: ReturnStorePort,
        tasks: TaskStorePort,
        taskLines: TaskLineBuilder,
        processed: EventRecordPort,
        tx: TransactionRunPort,
    ) = ReturnReceiveInPortAdapter(returns, tasks, taskLines, processed, tx)
}

fun main(args: Array<String>) {
    runApplication<WmsApplication>(*args)
}
