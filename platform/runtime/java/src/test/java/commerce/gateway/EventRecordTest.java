package commerce.gateway;

import static org.junit.jupiter.api.Assertions.assertEquals;

import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.Arrays;
import java.util.List;
import org.junit.jupiter.api.Test;

class EventRecordTest {
    @Test
    void carriesTheHeadersConsumersNeed() {
        var record = EventRecord.of("order", "id-1", "commerce.order.completed.v1", "o1", new byte[] {1}, Instant.parse("2026-01-02T03:04:05Z"));
        List<String> headers = Arrays.stream(record.headers().toArray()).map(h -> h.key() + "=" + new String(h.value(), StandardCharsets.UTF_8)).toList();
        assertEquals(List.of("ce_id=id-1", "ce_type=commerce.order.completed.v1", "ce_source=order", "ce_time=2026-01-02T03:04:05Z"), headers);
        assertEquals("o1", record.key());
    }
}
