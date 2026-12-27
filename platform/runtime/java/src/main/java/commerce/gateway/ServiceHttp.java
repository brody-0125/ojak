package commerce.gateway;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.List;
import org.springframework.http.HttpRequest;
import org.springframework.http.HttpStatusCode;
import org.springframework.http.client.ClientHttpResponse;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientResponseException;
import org.springframework.web.util.UriUtils;

/** 생성된 클라이언트가 쓰는 연결. 추적 헤더는 Spring이 준 builder가 붙인다. */
public final class ServiceHttp {
    private ServiceHttp() {}

    /** Spring은 주소를 다시 인코딩하므로, 이미 인코딩된 주소는 풀어서 넘긴다. 모의 서버의 주소에는 스펙의 제목이 들어 있어 공백과 한글이 있을 수 있다. */
    public static String address(String url) {
        return UriUtils.decode(url, StandardCharsets.UTF_8);
    }

    public static RestClient client(RestClient.Builder builder, String serviceKey, String baseUrl, List<CallPolicy> policies) {
        var policy = new PolicyInterceptor(baseUrl, policies);
        // 요청을 직접 보내므로 다른 인터셉터보다 뒤에 둔다.
        return builder.clone().baseUrl(address(baseUrl)).messageConverters(StrictJson::apply).defaultStatusHandler(HttpStatusCode::is3xxRedirection, ServiceHttp::redirected).defaultHeader("X-Service-Key", serviceKey).requestInterceptors(all -> all.add(policy)).build();
    }

    /** 따라가지 않은 redirect를 본문이 빈 성공으로 읽지 않는다. */
    private static void redirected(HttpRequest request, ClientHttpResponse response) throws IOException {
        throw new RestClientResponseException("The response is a redirect, which is not followed", response.getStatusCode(), response.getStatusText(), response.getHeaders(), null, null);
    }
}
