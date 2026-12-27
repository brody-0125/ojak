package commerce.gateway;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.net.InetSocketAddress;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.Executors;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpMethod;
import org.springframework.web.client.ResourceAccessException;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientResponseException;

/** 네 언어의 공통 코드가 같은 상황에서 같은 결과를 내는지 확인한다. 같은 표를 언어마다 시험한다. */
class ServiceHttpTest {
    private final Map<String, Integer> calls = new ConcurrentHashMap<>();
    private final Set<String> bodies = ConcurrentHashMap.newKeySet();

    private record Case(String method, String name, int status, int calls) {}

    @Test
    void policyLimitsAndRetries() throws IOException {
        var server = HttpServer.create(new InetSocketAddress("localhost", 0), 0);
        server.setExecutor(Executors.newVirtualThreadPerTaskExecutor());
        server.createContext("/", this::answer);
        server.start();
        try {
            String url = "http://localhost:" + server.getAddress().getPort() + "/api/v1";
            RestClient http = ServiceHttp.client(RestClient.builder(), "temp-order-key", url, List.of(
                    new CallPolicy("PUT", "/items/{id}", 1000, 100, 2), new CallPolicy("PATCH", "/items/{id}", 1000, 100, 1)));
            for (Case c : List.of(
                    new Case("PUT", "once", 200, 2), new Case("PUT", "reset", 200, 2), new Case("PUT", "body", 200, 2), new Case("PUT", "missing", 404, 1),
                    new Case("PUT", "bug", 500, 1), new Case("PUT", "wait", 503, 1), new Case("PUT", "huge", 503, 1), new Case("PUT", "negative", 200, 2), new Case("PUT", "slow", 0, 2), new Case("PATCH", "patch", 503, 1))) {
                assertEquals(c, new Case(c.method(), c.name(), send(http, c.method(), url + "/items/" + c.name()), calls.get(c.name())));
            }
            assertEquals(Set.of("same body"), bodies);
            var unknown = assertThrows(ResourceAccessException.class, () -> http.get().uri(url + "/unknown/1").retrieve().toBodilessEntity());
            assertTrue(unknown.getMessage().contains("not listed in ojak.yaml"));
        } finally {
            server.stop(0);
        }
    }

    /** 모의 서버의 주소에는 퍼센트로 인코딩한 서비스 이름이 들어 있다. */
    @Test
    void encodedBasePath() throws IOException {
        var server = HttpServer.create(new InetSocketAddress("localhost", 0), 0);
        Set<String> paths = ConcurrentHashMap.newKeySet();
        server.createContext("/", exchange -> {
            paths.add(exchange.getRequestURI().getRawPath());
            exchange.sendResponseHeaders(200, -1);
            exchange.close();
        });
        server.start();
        try {
            String url = "http://localhost:" + server.getAddress().getPort() + "/rest/%EC%9E%AC%EA%B3%A0%20API/1.0.0";
            RestClient http = ServiceHttp.client(RestClient.builder(), "temp-order-key", url, List.of(new CallPolicy("GET", "/items", 1000, 100, 1)));
            assertEquals(200, http.get().uri(java.net.URI.create(url + "/items")).retrieve().toBodilessEntity().getStatusCode().value());
            // Kotlin의 생성 코드는 경로만 주고, 앞의 주소는 RestClient가 붙인다.
            assertEquals(200, http.get().uri("/items").retrieve().toBodilessEntity().getStatusCode().value());
            assertEquals(Set.of("/rest/%EC%9E%AC%EA%B3%A0%20API/1.0.0/items"), paths);
        } finally {
            server.stop(0);
        }
    }

    @Test
    void nonAsciiPathSegment() throws IOException {
        var server = HttpServer.create(new InetSocketAddress("localhost", 0), 0);
        server.createContext("/", exchange -> {
            exchange.sendResponseHeaders(200, -1);
            exchange.close();
        });
        server.start();
        try {
            String url = "http://localhost:" + server.getAddress().getPort();
            RestClient http = ServiceHttp.client(RestClient.builder(), "temp-order-key", url, List.of(new CallPolicy("GET", "/주문/{id}", 5000, 2000, 1)));
            assertEquals(200, http.get().uri(url + "/주문/{id}", "1").retrieve().toBodilessEntity().getStatusCode().value());
        } finally {
            server.stop(0);
        }
    }

    /** 서비스 키가 다른 곳으로 가지 않게 redirect를 따라가지 않는다. TypeScript와 Go의 생성 코드처럼 3xx를 오류로 알린다. */
    @Test
    void redirectDoesNotLeaveOrigin() throws IOException {
        var leaked = new java.util.concurrent.atomic.AtomicInteger();
        var other = HttpServer.create(new InetSocketAddress("localhost", 0), 0);
        other.createContext("/", exchange -> {
            leaked.incrementAndGet();
            exchange.sendResponseHeaders(200, -1);
            exchange.close();
        });
        var server = HttpServer.create(new InetSocketAddress("localhost", 0), 0);
        server.createContext("/", exchange -> {
            exchange.getResponseHeaders().set("Location", "http://localhost:" + other.getAddress().getPort() + "/away");
            exchange.sendResponseHeaders(302, -1);
            exchange.close();
        });
        other.start();
        server.start();
        try {
            String url = "http://localhost:" + server.getAddress().getPort();
            RestClient http = ServiceHttp.client(RestClient.builder(), "temp-order-key", url, List.of(new CallPolicy("GET", "/away", 5000, 2000, 1)));
            var redirected = assertThrows(RestClientResponseException.class, () -> http.get().uri(url + "/away").retrieve().toBodilessEntity());
            assertEquals(302, redirected.getStatusCode().value());
            assertEquals(0, leaked.get());
        } finally {
            server.stop(0);
            other.stop(0);
        }
    }

    private static int send(RestClient http, String method, String url) {
        try {
            return http.method(HttpMethod.valueOf(method)).uri(url).body("same body").retrieve().toEntity(String.class).getStatusCode().value();
        } catch (RestClientResponseException e) {
            return e.getStatusCode().value();
        } catch (ResourceAccessException e) {
            return 0;
        }
    }

    private void answer(HttpExchange exchange) throws IOException {
        bodies.add(new String(exchange.getRequestBody().readAllBytes(), java.nio.charset.StandardCharsets.UTF_8));
        String path = exchange.getRequestURI().getPath(), name = path.substring(path.lastIndexOf('/') + 1);
        boolean first = calls.merge(name, 1, Integer::sum) == 1;
        int status = switch (name) {
            case "once", "wait", "huge", "negative" -> first ? 503 : 200;
            case "patch" -> 503;
            case "bug" -> 500;
            case "missing" -> 404;
            default -> 200;
        };
        Map<String, String> after = Map.of("wait", "60", "huge", "99999999999999999999", "negative", "-5");
        if (first && after.containsKey(name)) exchange.getResponseHeaders().set("Retry-After", after.get(name));
        if (name.equals("reset") && first) {
            exchange.close();
            return;
        }
        if (name.equals("slow")) pause();
        exchange.sendResponseHeaders(status, 2);
        if (name.equals("body") && first) { // 헤더만 먼저 보내고 본문을 늦게 보낸다.
            exchange.getResponseBody().flush();
            pause();
        }
        exchange.getResponseBody().write("ok".getBytes());
        exchange.close();
    }

    private static void pause() {
        try {
            Thread.sleep(300);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }

    /** 따라가지 않은 redirect와 규약에 없는 오류 본문도 종류로 구별한다. */
    @Test
    void redirectsAndOddProblems() throws IOException {
        var server = HttpServer.create(new InetSocketAddress("localhost", 0), 0);
        server.createContext("/", exchange -> {
            boolean moved = exchange.getRequestURI().getPath().equals("/moved");
            if (moved) exchange.getResponseHeaders().add("Location", "http://other.example.com/");
            byte[] body = moved ? new byte[0] : "{\"code\":7,\"detail\":{\"a\":1}}".getBytes();
            exchange.sendResponseHeaders(moved ? 302 : 400, moved ? -1 : body.length);
            if (!moved) exchange.getResponseBody().write(body);
            exchange.close();
        });
        server.start();
        try {
            String url = "http://localhost:" + server.getAddress().getPort();
            RestClient http = ServiceHttp.client(RestClient.builder(), "temp-order-key", url, List.of(new CallPolicy("GET", "/moved", 1000, 1000, 1), new CallPolicy("GET", "/odd", 1000, 1000, 1)));
            var moved = assertThrows(RemoteException.class, () -> RemoteException.call("item", () -> http.get().uri("/moved").retrieve().body(String.class)));
            assertEquals(List.of(RemoteException.Kind.PROTOCOL, 302), List.of(moved.kind(), moved.status()));
            var odd = assertThrows(RemoteException.class, () -> RemoteException.call("item", () -> http.get().uri("/odd").retrieve().body(String.class)));
            assertEquals(List.of(RemoteException.Kind.REJECTED, 400, "7", "The item service rejected the request."), List.of(odd.kind(), odd.status(), odd.code(), odd.getMessage()));
        } finally {
            server.stop(0);
        }
    }
}
