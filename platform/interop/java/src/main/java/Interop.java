import commerce.wms.v1.OutboundShipped;
import io.apicurio.registry.serde.protobuf.ProtobufKafkaSerializer;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.apache.kafka.clients.consumer.KafkaConsumer;
import org.apache.kafka.clients.producer.KafkaProducer;
import org.apache.kafka.clients.producer.ProducerRecord;
import org.apache.kafka.common.TopicPartition;
import org.apache.kafka.common.serialization.ByteArrayDeserializer;
import org.apache.kafka.common.serialization.ByteArraySerializer;

/** produce의 세 번째 값은 본문 형식이다. serde로 시작하면 Apicurio의 직렬화기를 쓴다. */
public class Interop {
    private static final Map<String, Object> KAFKA = Map.of(
            "bootstrap.servers", System.getenv().getOrDefault("KAFKA_BROKERS", "localhost:9092"),
            "security.protocol", "SASL_PLAINTEXT", "sasl.mechanism", "PLAIN",
            "sasl.jaas.config", "org.apache.kafka.common.security.plain.PlainLoginModule required username=\"admin\" password=\"temp-admin-kafka\";");

    public static void main(String[] args) throws Exception {
        if (args[0].equals("produce")) produce(args[1], args[2], args.length > 3 ? args[3] : "plain");
        else for (int i = 1; i < args.length; i++) System.out.println(args[i] + "\t" + read(args[i]));
    }

    private static void produce(String topic, String compression, String body) throws Exception {
        var line = OutboundShipped.Line.newBuilder().setSkuId("SKU").setQuantity(5);
        var event = OutboundShipped.newBuilder().setOrderId("ord_interop")
                .addPackages(OutboundShipped.Package.newBuilder().setPackageId("p1").setTrackingNumber("T1").addAllLines(java.util.Collections.nCopies(100, line.build()))).build();
        var config = new HashMap<>(KAFKA);
        config.put("compression.type", compression);
        var record = new ProducerRecord<String, byte[]>(topic, null, "ord_interop", null);
        record.headers().add("ce_id", "1".getBytes(StandardCharsets.UTF_8));
        byte[] value = event.toByteArray();
        if (body.startsWith("serde")) {
            var serializer = new ProtobufKafkaSerializer<OutboundShipped>();
            var options = new HashMap<String, Object>(Map.of(
                    "apicurio.registry.url", System.getenv().getOrDefault("REGISTRY_URL", "http://localhost:8070") + "/apis/registry/v3",
                    "apicurio.registry.artifact.group-id", "commerce", "apicurio.registry.artifact.artifact-id", "commerce.wms.outbound-shipped.v1",
                    "apicurio.registry.find-latest", true, "apicurio.registry.auto-register", false));
            options.putAll(Map.of(
                    "apicurio.registry.auth.service.token.endpoint", System.getenv().getOrDefault("KEYCLOAK_REALM_URL", "http://localhost:8180/realms/platform") + "/protocol/openid-connect/token",
                    "apicurio.registry.auth.client.id", System.getenv().getOrDefault("OJAK_CLIENT_ID", "ojak-ci"),
                    "apicurio.registry.auth.client.secret", System.getenv().getOrDefault("OJAK_CLIENT_SECRET", "ojak-ci-temp-secret")));
            if (!body.equals("serde-default")) options.put("apicurio.registry.headers.enabled", true);
            if (body.equals("serde-standard")) options.put("apicurio.registry.serde.send-type-ref", false);
            serializer.configure(options, false);
            value = serializer.serialize(topic, record.headers(), event);
        }
        try (var producer = new KafkaProducer<>(config, new org.apache.kafka.common.serialization.StringSerializer(), new ByteArraySerializer())) {
            producer.send(new ProducerRecord<>(topic, null, "ord_interop", value, record.headers())).get();
        }
        System.exit(0); // 직렬화기가 띄운 스레드를 기다리지 않는다.
    }

    private static String read(String topic) {
        try (var consumer = new KafkaConsumer<>(KAFKA, new ByteArrayDeserializer(), new ByteArrayDeserializer())) {
            var partition = List.of(new TopicPartition(topic, 0));
            consumer.assign(partition);
            consumer.seekToBeginning(partition);
            for (var r : consumer.poll(Duration.ofSeconds(10))) {
                var e = OutboundShipped.parseFrom(r.value());
                boolean same = e.getOrderId().equals("ord_interop") && e.getPackages(0).getLinesCount() == 100
                        && new String(r.headers().lastHeader("ce_id").value(), StandardCharsets.UTF_8).equals("1");
                return same ? "ok" : "값이 다름";
            }
            return "시간 초과";
        } catch (Exception e) {
            return String.valueOf(e.getMessage()).lines().findFirst().orElse("오류");
        }
    }
}
