package commerce.gateway;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;

import com.fasterxml.jackson.annotation.JsonProperty;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.net.InetSocketAddress;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Map;
import java.util.function.Supplier;
import org.junit.jupiter.api.Test;
import org.springframework.core.ParameterizedTypeReference;
import org.springframework.web.client.RestClient;

/** 생성한 Java 타입은 객체형 필드를 쓰므로 읽는 결과가 바뀌지 않는다. */
class StrictJsonTest {
    public static class JavaModel {
        public Integer count;
        public Boolean done;
    }

    @Test
    void javaModelsKeepNullAndSourceMapperIsUntouched() throws IOException {
        var source = new ObjectMapper();
        var strict = StrictJson.of(source);
        var read = strict.readValue("{\"count\":null}", JavaModel.class);
        assertNull(read.count);
        assertNull(read.done);
        assertEquals(0, source.readValue("null", int.class));
        assertThrows(IOException.class, () -> strict.readValue("null", int.class));
        // 필드를 더하는 것은 깨지지 않는 변경이다. new ObjectMapper()는 모르는 필드가 있으면 실패한다.
        assertThrows(IOException.class, () -> source.readValue("{\"added\":1}", JavaModel.class));
        assertNull(strict.readValue("{\"added\":1}", JavaModel.class).count);
        assertNull(EventJson.read(source, "{}".getBytes(), JavaModel.class).count);
    }

    /** 생성한 Java 타입의 모양 */
    public static class Order {
        @JsonProperty(value = "id", required = true) public String id;
        @JsonProperty(value = "memo") public String memo;
        @JsonProperty(value = "count") public Integer count;
        @JsonProperty(value = "lines") public List<Order> lines;
        @JsonProperty(value = "byKey") public Map<String, Order> byKey;
        @JsonProperty(value = "at") public OffsetDateTime at;
    }

    @Test
    void nestedRequiredFieldsAreChecked() throws IOException {
        var json = new ObjectMapper();
        for (var body : List.of("{\"id\":\"a\",\"lines\":[{\"memo\":\"m\"}]}", "{\"id\":\"a\",\"byKey\":{\"k\":{\"id\":null}}}", "{\"memo\":\"m\"}")) {
            var failed = assertThrows(IOException.class, () -> EventJson.read(json, body.getBytes(), Order.class));
            assertEquals("Order is missing a required field: id", failed.getMessage());
        }
        assertEquals("b", EventJson.read(json, "{\"id\":\"a\",\"memo\":null,\"lines\":[{\"id\":\"b\"}]}".getBytes(), Order.class).lines.get(0).id);
        assertThrows(IOException.class, () -> EventJson.read(json, "{\"id\":\"a\",\"count\":1.5}".getBytes(), Order.class));
    }

    @Test
    void incompleteResponsesAreProtocolErrors() throws IOException {
        var server = HttpServer.create(new InetSocketAddress("localhost", 0), 0);
        server.createContext("/", exchange -> {
            byte[] body = (exchange.getRequestURI().getPath().equals("/list") ? "[{\"id\":\"a\"},{}]" : "{\"id\":\"a\",\"lines\":[{}]}").getBytes();
            exchange.getResponseHeaders().add("Content-Type", "application/json");
            exchange.sendResponseHeaders(200, body.length);
            exchange.getResponseBody().write(body);
            exchange.close();
        });
        server.start();
        try {
            var http = ServiceHttp.client(RestClient.builder(), "temp-order-key", "http://localhost:" + server.getAddress().getPort(), List.of(new CallPolicy("GET", "/list", 1000, 1000, 1), new CallPolicy("GET", "/one", 1000, 1000, 1)));
            for (Supplier<Object> call : List.<Supplier<Object>>of(() -> http.get().uri("/one").retrieve().body(Order.class), () -> http.get().uri("/list").retrieve().body(new ParameterizedTypeReference<List<Order>>() {})))
                assertEquals(RemoteException.Kind.PROTOCOL, assertThrows(RemoteException.class, () -> RemoteException.call("item", call)).kind());
        } finally {
            server.stop(0);
        }
    }
}
