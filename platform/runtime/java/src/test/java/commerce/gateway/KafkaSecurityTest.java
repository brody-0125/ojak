package commerce.gateway;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

import java.util.HashMap;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.springframework.core.env.MapPropertySource;
import org.springframework.core.env.StandardEnvironment;

class KafkaSecurityTest {
    private static Map<String, Object> properties(Map<String, Object> variables) {
        var env = new StandardEnvironment();
        // 실행하는 컴퓨터의 환경 변수가 결과를 바꾸지 않게 한다.
        env.getPropertySources().remove(StandardEnvironment.SYSTEM_ENVIRONMENT_PROPERTY_SOURCE_NAME);
        env.getPropertySources().remove(StandardEnvironment.SYSTEM_PROPERTIES_PROPERTY_SOURCE_NAME);
        var values = new HashMap<>(variables);
        values.put("spring.application.name", "order");
        env.getPropertySources().addFirst(new MapPropertySource("test", values));
        return KafkaSecurity.properties(env);
    }

    @Test
    void 기본값은_PLAIN이다() {
        var actual = properties(Map.of("KAFKA_PASSWORD", "a\"b"));
        assertEquals("SASL_PLAINTEXT", actual.get("spring.kafka.security.protocol"));
        assertEquals("PLAIN", actual.get("spring.kafka.properties.sasl.mechanism"));
        assertEquals("org.apache.kafka.common.security.plain.PlainLoginModule required username=\"order\" password=\"a\\\"b\";", actual.get("spring.kafka.properties.sasl.jaas.config"));
    }

    @Test
    void 환경_변수로_TLS와_SCRAM을_쓴다() {
        var actual = properties(Map.of("KAFKA_PASSWORD", "secret", "KAFKA_SASL_MECHANISM", "scram-sha-512", "KAFKA_CA_FILE", "/etc/ca.pem"));
        assertEquals("SASL_SSL", actual.get("spring.kafka.security.protocol"));
        assertEquals("SCRAM-SHA-512", actual.get("spring.kafka.properties.sasl.mechanism"));
        assertEquals("file:/etc/ca.pem", actual.get("spring.kafka.ssl.trust-store-location"));
        assertEquals("SASL_SSL", properties(Map.of("KAFKA_PASSWORD", "secret", "KAFKA_SSL", "true")).get("spring.kafka.security.protocol"));
    }

    @Test
    void 인증이_없는_Kafka는_none이라고_적었을_때만_쓴다() {
        assertEquals(Map.of("spring.kafka.security.protocol", "PLAINTEXT"), properties(Map.of("KAFKA_SASL_MECHANISM", "none")));
        assertEquals(Map.of("spring.kafka.security.protocol", "SSL"), properties(Map.of("KAFKA_SASL_MECHANISM", "none", "KAFKA_SSL", "true")));
    }

    @Test
    void 비밀번호가_없거나_모르는_방식이면_멈춘다() {
        assertThrows(IllegalStateException.class, () -> properties(Map.of()));
        assertThrows(IllegalStateException.class, () -> properties(Map.of("KAFKA_PASSWORD", "secret", "KAFKA_SASL_MECHANISM", "gssapi")));
        assertThrows(IllegalStateException.class, () -> properties(Map.of("KAFKA_PASSWORD", "secret", "KAFKA_SSL", "yes")));
    }
}
