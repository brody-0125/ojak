package commerce.gateway;

import java.nio.charset.StandardCharsets;
import java.time.Instant;
import org.apache.kafka.clients.producer.ProducerRecord;

/** 보낼 이벤트. 받는 코드가 요구하는 헤더를 붙인다. 보내지 못해 다시 보낼 때는 같은 id를 쓴다. */
public final class EventRecord {
    private EventRecord() {}

    public static ProducerRecord<String, byte[]> of(String service, String id, String topic, String key, byte[] body, Instant at) {
        var record = new ProducerRecord<>(topic, key, body);
        header(record, "ce_id", id);
        header(record, "ce_type", topic);
        header(record, "ce_source", service);
        header(record, "ce_time", at.toString());
        return record;
    }

    private static void header(ProducerRecord<String, byte[]> record, String name, String value) {
        record.headers().add(name, value.getBytes(StandardCharsets.UTF_8));
    }
}
