package commerce.gateway;

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.lang.reflect.Proxy;
import org.junit.jupiter.api.Test;
import org.springframework.http.server.observation.ServerRequestObservationContext;

class ObservationTest {
    private static <T> T stub(Class<T> type, String uri) {
        return type.cast(Proxy.newProxyInstance(type.getClassLoader(), new Class<?>[] {type}, (p, method, args) -> method.getName().equals("getRequestURI") ? uri : null));
    }

    private static ServerRequestObservationContext request(String uri) {
        return new ServerRequestObservationContext(stub(HttpServletRequest.class, uri), stub(HttpServletResponse.class, uri));
    }

    @Test
    void 상태_확인_요청은_추적하지_않는다() {
        var predicate = new GatewayConfiguration.SkipHealthChecks().skipActuatorObservations();
        assertFalse(predicate.test("http.server.requests", request("/actuator/health/readiness")));
        assertTrue(predicate.test("http.server.requests", request("/api/v1/orders")));
    }
}
