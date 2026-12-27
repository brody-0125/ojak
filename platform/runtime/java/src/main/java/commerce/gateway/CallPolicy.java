package commerce.gateway;

import java.util.List;

/** API 하나의 호출 방식. ojak이 스펙과 공통값으로 만든다. attempts가 1이면 다시 보내지 않는다. headers는 ojak.yaml에서 정한 확장 헤더다. */
public record CallPolicy(String method, String path, int timeoutMs, int attemptMs, int attempts, List<HeaderRule> headers) {
    public CallPolicy(String method, String path, int timeoutMs, int attemptMs, int attempts) {
        this(method, path, timeoutMs, attemptMs, attempts, List.of());
    }
}
