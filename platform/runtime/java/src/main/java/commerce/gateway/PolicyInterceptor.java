package commerce.gateway;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.net.http.HttpClient;
import java.time.Duration;
import java.util.Arrays;
import java.util.List;
import java.util.Set;
import java.util.concurrent.ThreadLocalRandom;
import java.util.regex.Pattern;
import java.util.stream.Collectors;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpRequest;
import org.springframework.http.HttpStatusCode;
import org.springframework.http.client.ClientHttpRequestExecution;
import org.springframework.http.client.ClientHttpRequestInterceptor;
import org.springframework.http.client.ClientHttpResponse;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.util.StreamUtils;

/** API마다 정한 시간 제한과 재시도를 생성된 클라이언트의 모든 요청에 적용한다. */
final class PolicyInterceptor implements ClientHttpRequestInterceptor {
    private static final Set<Integer> RETRY = Set.of(429, 502, 503, 504);
    private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(1)).build();
    private final List<Entry> table;

    private record Entry(CallPolicy policy, Pattern path, List<HeaderValues.Header> headers) {}

    PolicyInterceptor(String base, List<CallPolicy> policies) {
        String root = URI.create(base).getRawPath().replaceAll("/$", "");
        table = policies.stream()
            .map(p -> new Entry(p, pattern(root + p.path()), HeaderValues.compile(p.headers()))).toList();
    }

    /** 경로의 점처럼 정규식에서 다른 뜻이 있는 문자를 글자 그대로 찾게 한다. */
    static Pattern pattern(String path) {
        return Pattern.compile(Arrays.stream(path.split("\\{[^}]+}", -1)).map(PolicyInterceptor::escapeNonAscii).map(Pattern::quote).collect(Collectors.joining("[^/]+")));
    }

    /** 요청 경로는 ASCII가 아닌 글자가 퍼센트로 인코딩되어 있으므로 스펙의 고정 구간도 같은 모양으로 바꾼다. */
    private static String escapeNonAscii(String text) {
        var out = new StringBuilder();
        for (byte b : text.getBytes(StandardCharsets.UTF_8)) {
            out.append(b >= 0 ? String.valueOf((char) b) : String.format("%%%02X", b & 0xff));
        }
        return out.toString();
    }

    @Override
    public ClientHttpResponse intercept(HttpRequest request, byte[] body, ClientHttpRequestExecution next) throws IOException {
        String path = request.getURI().getRawPath(), method = request.getMethod().name();
        Entry entry = table.stream().filter(e -> e.policy().method().equals(method) && e.path().matcher(path).matches())
            .findFirst().orElseThrow(() -> new IOException("This API is not listed in ojak.yaml: " + method + " " + path));
        CallPolicy policy = entry.policy();
        long deadline = System.nanoTime() + policy.timeoutMs() * 1_000_000L;
        for (int attempt = 1; ; attempt++) {
            Buffered response = null;
            IOException failure = null;
            try {
                response = once(request, entry.headers(), body, Math.max(1, Math.min(policy.attemptMs(), (deadline - System.nanoTime()) / 1_000_000)));
            } catch (IOException e) {
                failure = e;
            }
            if (response != null && !RETRY.contains(response.status)) return response;
            long wait = ThreadLocalRandom.current().nextLong(Math.min(1000, 100L << (attempt - 1)));
            String after = response == null ? null : response.headers.getFirst("Retry-After");
            // 아주 큰 값은 하루로 본다. 어차피 제한 시간을 넘어 다시 보내지 않는다.
            if (after != null && after.matches("\\d+")) wait = after.length() > 5 ? 86_400_000 : Long.parseLong(after) * 1000;
            if (attempt >= policy.attempts() || System.nanoTime() + wait * 1_000_000 >= deadline) {
                if (response != null) return response;
                throw failure;
            }
            try {
                Thread.sleep(wait);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                throw new IOException(e);
            }
        }
    }

    /** 본문까지 받아야 끝난 것으로 본다. */
    private Buffered once(HttpRequest original, List<HeaderValues.Header> headers, byte[] body, long limit) throws IOException {
        JdkClientHttpRequestFactory factory = new JdkClientHttpRequestFactory(http);
        factory.setReadTimeout(Duration.ofMillis(limit));
        var request = factory.createRequest(original.getURI(), original.getMethod());
        original.getHeaders().forEach((name, values) -> request.getHeaders().put(name, values));
        // 시각이 든 토큰은 다시 보낼 때도 새로 만든다.
        for (var header : headers) request.getHeaders().set(header.name(), header.value().apply(original.getMethod().name(), original.getURI().getRawPath()));
        if (body.length > 0) StreamUtils.copy(body, request.getBody());
        try (ClientHttpResponse r = request.execute()) {
            return new Buffered(r.getStatusCode().value(), r.getStatusText(), r.getHeaders(), r.getBody().readAllBytes());
        }
    }

    private record Buffered(int status, String getStatusText, HttpHeaders headers, byte[] content) implements ClientHttpResponse {
        @Override public HttpStatusCode getStatusCode() { return HttpStatusCode.valueOf(status); }

        @Override public HttpHeaders getHeaders() { return headers; }

        @Override public InputStream getBody() { return new ByteArrayInputStream(content); }

        @Override public void close() {}
    }
}
