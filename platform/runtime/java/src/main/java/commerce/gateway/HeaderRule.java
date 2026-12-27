package commerce.gateway;

/** 요청에 붙일 확장 헤더 하나. kind는 env, file, value, sign, provider 가운데 하나다. */
public record HeaderRule(String name, String kind, String source, Sign sign) {
    /** 계정을 salt로 서명해 토큰을 만드는 규칙. 기본값과 검사는 ojak이 정한다. */
    public record Sign(String account, String accountEnv, String saltEnv, String saltFile, String saltEncoding, String algorithm,
            int expiresInSeconds, boolean milliseconds, String message, String token, String encoding, String claims, boolean perRequest) {}
}
