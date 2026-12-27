package commerce.gateway;

import static org.junit.jupiter.api.Assertions.assertArrayEquals;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import ch.qos.logback.classic.Level;
import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.read.ListAppender;
import io.micrometer.tracing.Tracer;
import java.nio.charset.StandardCharsets;
import java.util.List;
import org.apache.kafka.clients.consumer.ConsumerRecord;
import org.apache.kafka.clients.consumer.MockConsumer;
import org.apache.kafka.clients.consumer.OffsetResetStrategy;
import org.apache.kafka.clients.producer.MockProducer;
import org.apache.kafka.common.serialization.ByteArraySerializer;
import org.apache.kafka.common.serialization.StringSerializer;
import org.junit.jupiter.api.Test;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.support.StaticListableBeanFactory;
import org.springframework.kafka.core.KafkaTemplate;

class DeadLetterTest {
    @Test
    void logsTheCauseOfASingleAttempt() {
        movesTheEvent(1, new IllegalStateException("재고가 없다"));
    }

    @Test
    void logsTheCauseOfAnErrorThatIsNotRetried() {
        movesTheEvent(3, new ClassCastException("재고가 없다"));
    }

    private static void movesTheEvent(int attempts, Exception failure) {
        var producer = new MockProducer<>(true, null, new StringSerializer(), new ByteArraySerializer());
        var configuration = new GatewayConfiguration(new StaticListableBeanFactory().getBeanProvider(Tracer.class));
        var handler = configuration.kafkaErrorHandler(new KafkaTemplate<>(() -> producer), "order.dead-letter.v1", attempts);
        var record = new ConsumerRecord<>("payment.approved.v1", 0, 7, "k", "본문".getBytes(StandardCharsets.UTF_8));
        record.headers().add("ce_id", "e-1".getBytes(StandardCharsets.UTF_8));
        var logger = (Logger) LoggerFactory.getLogger("commerce.events");
        var logs = new ListAppender<ILoggingEvent>();
        logs.start();
        logger.addAppender(logs);
        try {
            assertTrue(handler.handleOne(failure, record, new MockConsumer<String, byte[]>(OffsetResetStrategy.EARLIEST), null));
        } finally {
            logger.detachAppender(logs);
        }

        var sent = producer.history().getFirst();
        assertEquals("order.dead-letter.v1", sent.topic());
        // 파티션을 정하지 않아야 KafkaTemplate이 키로 고른다.
        assertNull(sent.partition());
        assertEquals("k", sent.key());
        assertArrayEquals(record.value(), sent.value());
        var log = logs.list.getLast();
        assertEquals(Level.ERROR, log.getLevel());
        assertEquals("Event moved to the dead letter topic order.dead-letter.v1: payment.approved.v1", log.getFormattedMessage());
        assertEquals(List.of("event_id=\"e-1\""), log.getKeyValuePairs().stream().map(Object::toString).toList());
        assertTrue(log.getThrowableProxy().getMessage().contains("재고가 없다"));
    }
}
