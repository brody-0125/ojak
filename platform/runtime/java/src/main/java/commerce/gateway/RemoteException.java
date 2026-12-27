package commerce.gateway;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.function.Supplier;
import org.springframework.web.client.ResourceAccessException;
import org.springframework.web.client.RestClientException;
import org.springframework.web.client.RestClientResponseException;

/** 다른 서비스를 부르다 생긴 오류. 업무 오류로 바꾸는 일은 부르는 쪽 어댑터가 한다. */
public class RemoteException extends RuntimeException {
    public enum Kind {
        /** 상대가 요청을 거절했다. 다시 보내도 결과가 같다. */
        REJECTED,
        /** 연결 실패, 429, 5xx. 멱등 요청이면 다시 보내도 된다. */
        UNAVAILABLE,
        /** 스펙과 다른 응답이다. */
        PROTOCOL
    }

    private static final ObjectMapper JSON = new ObjectMapper();
    private final Kind kind;
    private final int status;
    private final String code;

    private RemoteException(Kind kind, int status, String code, String detail, Throwable cause) {
        super(detail, cause);
        this.kind = kind;
        this.status = status;
        this.code = code;
    }

    public Kind kind() { return kind; }

    /** 응답을 받지 못했으면 0이다. */
    public int status() { return status; }

    public String code() { return code; }

    public static <T> T call(String service, Supplier<T> request) {
        try {
            return request.get();
        } catch (RestClientException e) {
            throw of(service, e);
        }
    }

    public static void run(String service, Runnable request) {
        call(service, () -> {
            request.run();
            return null;
        });
    }

    private static RemoteException of(String service, RestClientException e) {
        if (e instanceof ResourceAccessException) return new RemoteException(Kind.UNAVAILABLE, 0, "UPSTREAM_UNAVAILABLE", "Could not connect to the " + service + " service.", e);
        if (!(e instanceof RestClientResponseException response)) return new RemoteException(Kind.PROTOCOL, 0, "UPSTREAM_ERROR", "Could not read the response of the " + service + " service.", e);
        int status = response.getStatusCode().value();
        if (status == 429 || status >= 500) return new RemoteException(Kind.UNAVAILABLE, status, "UPSTREAM_UNAVAILABLE", "The " + service + " service did not respond: " + status, e);
        if (status < 400) return new RemoteException(Kind.PROTOCOL, status, "UPSTREAM_ERROR", "Could not read the response of the " + service + " service.", e);
        String code = "UPSTREAM_REJECTED";
        String detail = "The " + service + " service rejected the request.";
        try {
            var problem = JSON.readTree(response.getResponseBodyAsByteArray());
            code = text(problem.path("code"), code);
            detail = text(problem.path("detail"), detail);
        } catch (Exception ignored) {
            // 본문이 없으면 기본 문구를 쓴다.
        }
        return new RemoteException(Kind.REJECTED, status, code, detail, e);
    }

    private static String text(JsonNode value, String fallback) {
        return value.isValueNode() ? value.asText(fallback) : fallback;
    }
}
