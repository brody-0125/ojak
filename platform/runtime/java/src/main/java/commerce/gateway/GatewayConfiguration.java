package commerce.gateway;

import com.fasterxml.jackson.databind.ObjectMapper;
import io.micrometer.observation.ObservationPredicate;
import io.micrometer.tracing.Tracer;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.apache.kafka.clients.consumer.ConsumerRecord;
import org.apache.kafka.common.TopicPartition;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.slf4j.event.Level;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.AutoConfiguration;
import org.springframework.boot.autoconfigure.condition.ConditionalOnClass;
import org.springframework.boot.autoconfigure.condition.ConditionalOnMissingBean;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Bean;
import org.springframework.http.server.observation.ServerRequestObservationContext;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.kafka.listener.DeadLetterPublishingRecoverer;
import org.springframework.kafka.listener.DefaultErrorHandler;
import org.springframework.kafka.listener.RetryListener;
import org.springframework.kafka.support.converter.RecordMessageConverter;
import org.springframework.util.backoff.FixedBackOff;
import org.springframework.web.servlet.HandlerInterceptor;
import org.springframework.web.servlet.config.annotation.InterceptorRegistry;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;

import java.nio.charset.StandardCharsets;

// 앞은 Spring Boot 3, 뒤는 4의 이름이다. 없는 이름은 무시한다.
@AutoConfiguration(afterName = {
        "org.springframework.boot.autoconfigure.kafka.KafkaAutoConfiguration", "org.springframework.boot.kafka.autoconfigure.KafkaAutoConfiguration",
        "org.springframework.boot.autoconfigure.jackson.JacksonAutoConfiguration", "org.springframework.boot.jackson2.autoconfigure.Jackson2AutoConfiguration"})
public class GatewayConfiguration implements WebMvcConfigurer {
    private static final Logger log = LoggerFactory.getLogger("commerce.access");
    private static final Logger events = LoggerFactory.getLogger("commerce.events");
    private static final String STARTED = GatewayConfiguration.class.getName() + ".started";
    private final ObjectProvider<Tracer> tracer;

    GatewayConfiguration(ObjectProvider<Tracer> tracer) {
        this.tracer = tracer;
    }

    /** Spring Boot 4는 Jackson 3의 bean만 만든다. 이벤트를 읽는 코드는 Jackson 2를 쓰므로 여기서 만든다. 서비스의 응답을 만드는 데는 쓰지 않는다. */
    @ConditionalOnClass(name = "tools.jackson.databind.ObjectMapper")
    @ConditionalOnMissingBean
    @Bean
    ObjectMapper jackson2ObjectMapper() {
        return StrictJson.standard();
    }

    /** Spring Boot가 이 bean을 listener에 연결한다. 서비스가 converter를 직접 정하면 만들지 않는다. */
    @ConditionalOnMissingBean(RecordMessageConverter.class)
    @Bean
    EventMessageConverter eventMessageConverter(ObjectProvider<ObjectMapper> json) {
        return new EventMessageConverter(() -> json.getIfAvailable(StrictJson::standard));
    }

    /** AsyncAPI에 적힌 횟수만큼 1초 간격으로 처리해 보고, 그래도 실패하면 실패 토픽으로 보낸다. */
    // 이벤트를 받지 않고 API만 부르는 서비스에는 실패 토픽이 없다.
    @ConditionalOnProperty("ojak.events.dead-letter")
    @Bean
    DefaultErrorHandler kafkaErrorHandler(KafkaTemplate<String, byte[]> kafka, @Value("${ojak.events.dead-letter}") String deadLetter, @Value("${ojak.events.attempts}") int attempts) {
        // 음수는 파티션을 정하지 않는다는 뜻이다. 다른 언어처럼 메시지 키로 골라 같은 키의 순서를 지킨다.
        var recoverer = new DeadLetterPublishingRecoverer(kafka, (r, e) -> new TopicPartition(deadLetter, -1));
        var handler = new DefaultErrorHandler(recoverer, new FixedBackOff(1000, attempts - 1));
        // 기록하지 않으면 처리하지 못한 이벤트가 아무 표시 없이 실패 토픽으로 간다.
        handler.setRetryListeners(new RetryListener() {
            @Override
            public void failedDelivery(ConsumerRecord<?, ?> record, Exception failure, int attempt) {
                events.atWarn().addKeyValue("event_id", eventId(record)).setCause(failure).log("Event handling failed: {}, attempt {} of {}", record.topic(), attempt, attempts);
            }

            @Override
            public void recovered(ConsumerRecord<?, ?> record, Exception failure) {
                // 한 번만 시도하는 설정이거나 다시 시도하지 않는 오류이면 failedDelivery가 불리지 않으므로 원인을 여기에도 남긴다.
                events.atError().addKeyValue("event_id", eventId(record)).setCause(failure).log("Event moved to the dead letter topic {}: {}", deadLetter, record.topic());
            }
        });
        return handler;
    }

    /** 누가 불렀는지 추적 정보에 남기고, 요청마다 로그를 한 줄 남긴다. 호출자는 ojak usage가 선언과 비교할 때 쓴다. */
    @Override
    public void addInterceptors(InterceptorRegistry registry) {
        registry.addInterceptor(new HandlerInterceptor() {
            @Override
            public boolean preHandle(HttpServletRequest request, HttpServletResponse response, Object handler) {
                var span = tracer.stream().map(Tracer::currentSpan).findFirst().orElse(null);
                String caller = caller(request);
                if (span != null && !caller.isEmpty()) span.tag("ojak.caller", caller);
                request.setAttribute(STARTED, System.nanoTime());
                return true;
            }

            @Override
            public void afterCompletion(HttpServletRequest request, HttpServletResponse response, Object handler, Exception failure) {
                if (request.getRequestURI().startsWith("/actuator")) return;
                int status = response.getStatus();
                long ms = (System.nanoTime() - (long) request.getAttribute(STARTED)) / 1_000_000;
                log.atLevel(status >= 500 ? Level.ERROR : status >= 400 ? Level.WARN : Level.INFO)
                        .addKeyValue("caller", caller(request)).setCause(failure)
                        .log("{} {} {} {}ms", request.getMethod(), request.getRequestURI(), status, ms);
            }
        });
    }

    /** 상태 확인은 몇 초마다 오므로 추적에 남기지 않는다. */
    @ConditionalOnClass(name = "io.micrometer.observation.ObservationPredicate")
    @org.springframework.context.annotation.Configuration(proxyBeanMethods = false)
    static class SkipHealthChecks {
        @Bean
        ObservationPredicate skipActuatorObservations() {
            return (name, context) -> !(context instanceof ServerRequestObservationContext request && request.getCarrier().getRequestURI().startsWith("/actuator"));
        }
    }

    private static String eventId(ConsumerRecord<?, ?> record) {
        var header = record.headers().lastHeader("ce_id");
        return header == null || header.value() == null ? "" : new String(header.value(), StandardCharsets.UTF_8);
    }

    /** 개발용 서비스 키는 temp-서비스-key 형식이다. */
    private static String caller(HttpServletRequest request) {
        String key = request.getHeader("X-Service-Key");
        return key != null && key.matches("temp-.+-key") ? key.substring(5, key.length() - 4) : "";
    }
}
