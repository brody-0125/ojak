package commerce.gateway;

import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.function.BiFunction;

/** ojak.yaml의 provider에 적은 이름으로 서비스의 함수를 등록한다. 클라이언트를 만들기 전에 등록해야 한다. */
public final class HeaderProviders {
    private static final Map<String, BiFunction<String, String, String>> PROVIDERS = new ConcurrentHashMap<>();

    private HeaderProviders() {}

    /** 함수는 HTTP 메서드와 요청 경로를 받아 헤더 값을 돌려준다. */
    public static void register(String name, BiFunction<String, String, String> provider) {
        PROVIDERS.put(name, provider);
    }

    static BiFunction<String, String, String> get(String name) {
        var provider = PROVIDERS.get(name);
        if (provider == null) throw new IllegalStateException("The service does not start because no header provider is registered: " + name);
        return provider;
    }
}
