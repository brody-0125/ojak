package commerce.support

import io.micrometer.tracing.Tracer
import org.springframework.beans.factory.annotation.Value
import org.springframework.boot.autoconfigure.AutoConfiguration
import org.springframework.boot.jooq.autoconfigure.JooqAutoConfiguration
import org.springframework.boot.kafka.autoconfigure.KafkaAutoConfiguration
import org.springframework.boot.autoconfigure.task.TaskSchedulingAutoConfiguration
import org.springframework.context.annotation.Bean
import org.jooq.DSLContext
import org.springframework.kafka.core.KafkaTemplate
import org.springframework.scheduling.annotation.EnableScheduling
import org.springframework.scheduling.concurrent.ThreadPoolTaskScheduler
import org.springframework.transaction.support.TransactionTemplate
import org.springframework.web.servlet.config.annotation.InterceptorRegistry
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer

@AutoConfiguration(
    before = [TaskSchedulingAutoConfiguration::class],
    after = [JooqAutoConfiguration::class, KafkaAutoConfiguration::class],
    afterName = ["org.springframework.boot.micrometer.tracing.autoconfigure.MicrometerTracingAutoConfiguration"],
)
@EnableScheduling
class SupportConfiguration : WebMvcConfigurer {
    override fun addInterceptors(registry: InterceptorRegistry) {
        registry.addInterceptor(ServiceAuthInterceptor()).addPathPatterns("/api/**")
    }

    /** 예약 작업마다 스레드를 따로 쓴다. 하나로 돌리면 PG 응답을 기다리는 동안 이벤트를 발행하지 못한다. */
    @Bean
    fun taskScheduler(): ThreadPoolTaskScheduler = ThreadPoolTaskScheduler().apply {
        poolSize = 8
        setThreadNamePrefix("scheduled-")
    }

    @Bean
    fun outbox(db: DSLContext, tracer: Tracer): Outbox = Outbox(db, tracer)

    @Bean
    fun processedEvents(db: DSLContext): ProcessedEvents = ProcessedEvents(db)

    @Bean
    fun outboxRelay(
        db: DSLContext,
        tx: TransactionTemplate,
        kafka: KafkaTemplate<String, ByteArray>,
        @Value("\${spring.application.name}") service: String,
    ): OutboxRelay = OutboxRelay(db, tx, kafka, service)
}
