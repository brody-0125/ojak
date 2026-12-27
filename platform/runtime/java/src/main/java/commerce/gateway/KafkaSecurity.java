package commerce.gateway;

import org.springframework.boot.context.event.ApplicationEnvironmentPreparedEvent;
import org.springframework.context.ApplicationListener;
import org.springframework.core.env.ConfigurableEnvironment;
import org.springframework.core.env.Environment;
import org.springframework.core.env.MapPropertySource;

import java.util.HashMap;
import java.util.Map;

/**
 * TLS와 인증 방식을 환경 변수로 따로 고른다. 이벤트를 쓰는 서비스에만 적용한다.
 * KAFKA_SASL_MECHANISM(기본값 plain), KAFKA_SSL=true, 사설 인증서를 쓰면 KAFKA_CA_FILE
 * none은 인증이 없는 Kafka다. 직접 적었을 때만 비밀번호 없이 연결한다.
 * EnvironmentPostProcessor는 Spring Boot 3과 4에서 패키지가 달라, 두 버전에 모두 있는 이벤트를 쓴다.
 */
public class KafkaSecurity implements ApplicationListener<ApplicationEnvironmentPreparedEvent> {
    private static final Map<String, String> MODULES = Map.of(
            "plain", "org.apache.kafka.common.security.plain.PlainLoginModule",
            "scram-sha-256", "org.apache.kafka.common.security.scram.ScramLoginModule",
            "scram-sha-512", "org.apache.kafka.common.security.scram.ScramLoginModule");

    /** 순서를 정하지 않은 처리기는 application.yml을 읽은 뒤에 실행된다. */
    @Override
    public void onApplicationEvent(ApplicationEnvironmentPreparedEvent event) {
        ConfigurableEnvironment environment = event.getEnvironment();
        if (environment.containsProperty("ojak.events.attempts")) {
            environment.getPropertySources().addLast(new MapPropertySource("kafkaSecurity", properties(environment)));
        }
    }

    static Map<String, Object> properties(Environment env) {
        String mechanism = option(env, "KAFKA_SASL_MECHANISM", "plain"), ca = option(env, "KAFKA_CA_FILE", "");
        String secure = option(env, "KAFKA_SSL", String.valueOf(!ca.isEmpty()));
        boolean anonymous = mechanism.equals("none"), tls = secure.equals("true");
        if (!anonymous && !MODULES.containsKey(mechanism)) throw new IllegalStateException("KAFKA_SASL_MECHANISM must be one of plain, scram-sha-256, scram-sha-512, none: " + mechanism);
        if (!tls && !secure.equals("false")) throw new IllegalStateException("KAFKA_SSL must be true or false: " + secure);

        var values = new HashMap<String, Object>();
        values.put("spring.kafka.security.protocol", (anonymous ? "" : "SASL_") + (tls ? "SSL" : "PLAINTEXT"));
        if (!anonymous) {
            String password = env.getProperty("KAFKA_PASSWORD", "");
            if (password.isBlank()) throw new IllegalStateException("The service does not start because the environment variable KAFKA_PASSWORD is missing");
            values.put("spring.kafka.properties.sasl.mechanism", mechanism.toUpperCase());
            values.put("spring.kafka.properties.sasl.jaas.config", "%s required username=\"%s\" password=\"%s\";".formatted(
                    MODULES.get(mechanism), env.getRequiredProperty("spring.application.name"), password.replace("\\", "\\\\").replace("\"", "\\\"")));
        }
        if (tls && !ca.isEmpty()) {
            values.put("spring.kafka.ssl.trust-store-type", "PEM");
            values.put("spring.kafka.ssl.trust-store-location", "file:" + ca);
        }
        return values;
    }

    /** 값을 비워 둔 환경 변수는 지정하지 않은 것으로 본다. */
    private static String option(Environment env, String key, String missing) {
        String value = env.getProperty(key, "");
        return value.isBlank() ? missing : value;
    }
}
