package commerce.gateway;

import static org.junit.jupiter.api.Assertions.assertArrayEquals;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;

import com.sun.net.httpserver.HttpServer;
import java.io.File;
import java.io.IOException;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.List;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.web.client.RestClient;

/** 생성한 코드는 파일을 File로, JSON 문자열을 String으로 주고받는다. */
class PlainBodiesTest {
    @Test
    void filesAndJsonText() throws IOException {
        var server = HttpServer.create(new InetSocketAddress("localhost", 0), 0);
        var received = new AtomicReference<String>();
        server.createContext("/", exchange -> {
            var path = exchange.getRequestURI().getPath();
            received.set(exchange.getRequestHeaders().getFirst("Content-Type") + " " + new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8));
            byte[] body = switch (path) {
                case "/quoted" -> "\"a\\\"가\"".getBytes(StandardCharsets.UTF_8);
                case "/none" -> "null".getBytes(StandardCharsets.UTF_8);
                case "/bytes" -> "\"aGk=\"".getBytes(StandardCharsets.UTF_8);
                case "/plain" -> "a가".getBytes(StandardCharsets.UTF_8);
                default -> new byte[] {0, -1, 1};
            };
            exchange.getResponseHeaders().add("Content-Type", path.equals("/file") ? "application/pdf" : "application/json");
            exchange.sendResponseHeaders(200, body.length);
            exchange.getResponseBody().write(body);
            exchange.close();
        });
        server.start();
        var upload = Files.createTempFile("upload-", ".txt");
        try {
            String url = "http://localhost:" + server.getAddress().getPort();
            RestClient http = ServiceHttp.client(RestClient.builder(), "temp-order-key", url, List.of(new CallPolicy("GET", "/quoted", 1000, 1000, 1), new CallPolicy("GET", "/plain", 1000, 1000, 1), new CallPolicy("GET", "/none", 1000, 1000, 1), new CallPolicy("GET", "/bytes", 1000, 1000, 1), new CallPolicy("POST", "/file", 1000, 1000, 1)));
            assertEquals("a\"가", http.get().uri("/quoted").retrieve().body(String.class));
            assertEquals("a가", http.get().uri("/plain").retrieve().body(String.class));
            assertNull(http.get().uri("/none").retrieve().body(String.class));
            assertArrayEquals(new byte[] {'h', 'i'}, http.get().uri("/bytes").retrieve().body(byte[].class));
            Files.writeString(upload, "data");
            File file = http.post().uri("/file").contentType(MediaType.APPLICATION_OCTET_STREAM).body(upload.toFile()).retrieve().body(File.class);
            assertArrayEquals(new byte[] {0, -1, 1}, Files.readAllBytes(file.toPath()));
            Files.delete(file.toPath());
            assertEquals("application/octet-stream data", received.get());
        } finally {
            Files.delete(upload);
            server.stop(0);
        }
    }
}
