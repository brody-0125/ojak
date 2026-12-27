package commerce.gateway;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.time.Instant;
import java.util.Base64;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.function.BiFunction;
import java.util.function.Function;
import java.util.function.LongSupplier;
import java.util.regex.Pattern;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;

/** 확장 헤더의 값을 만든다. 없는 환경 변수, 파일, 함수는 클라이언트를 만들 때 실패시킨다. 값은 오류 메시지에 넣지 않는다. */
final class HeaderValues {
    private static final Pattern PLACEHOLDER = Pattern.compile("\\{(account|issuedAt|expiresAt|salt|signature)}");
    private static final Pattern SAFE = Pattern.compile("[\\t\\x20-\\x7e]*");

    private static final Map<String, Pattern> ENCODED = Map.of(
            "hex", Pattern.compile("(?:[0-9a-fA-F]{2})+"),
            "base64", Pattern.compile("(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?"));

    private HeaderValues() {}

    record Header(String name, BiFunction<String, String, String> value) {}

    static List<Header> compile(List<HeaderRule> rules) {
        return rules.stream().map(r -> new Header(r.name(), compile(r, System::getenv, () -> Instant.now().toEpochMilli()))).toList();
    }

    static BiFunction<String, String, String> compile(HeaderRule rule, Function<String, String> env, LongSupplier now) {
        BiFunction<String, String, String> value = switch (rule.kind()) {
            case "value" -> fixed(rule.source());
            case "env" -> fixed(required(env, rule.source()));
            case "file" -> (method, path) -> read(rule.source());
            case "provider" -> HeaderProviders.get(rule.source());
            case "sign" -> signed(rule.sign(), env, now);
            default -> throw new IllegalStateException("Unknown header kind: " + rule.kind() + ". Update the common package");
        };
        BiFunction<String, String, String> checked = (method, path) -> {
            String text = value.apply(method, path);
            if (text == null || !SAFE.matcher(text).matches()) throw new IllegalStateException("The value of the header " + rule.name() + " contains characters that cannot be put into a header");
            return text;
        };
        // 시작할 때 한 번 만들어 잘못된 설정을 바로 알린다. provider는 요청의 메서드와 경로가 있어야 해서 등록만 확인한다.
        if (rule.kind().equals("provider")) return checked;
        String first = checked.apply("", "");
        boolean once = rule.kind().equals("sign") ? !rule.sign().perRequest() : !rule.kind().equals("file");
        return once ? fixed(first) : checked;
    }

    private static BiFunction<String, String, String> fixed(String value) {
        return (method, path) -> value;
    }

    private static String required(Function<String, String> env, String name) {
        String value = env.apply(name);
        if (value == null || value.isEmpty()) throw new IllegalStateException("The service does not start because the environment variable " + name + " is missing");
        return value;
    }

    private static String read(String file) {
        try {
            String text = Files.readString(Path.of(file)).replaceAll("[\\r\\n]+$", "");
            if (text.isEmpty()) throw new IllegalStateException("The header file is empty: " + file);
            return text;
        } catch (IOException e) {
            throw new IllegalStateException("The header file cannot be read: " + file, e);
        }
    }

    private static BiFunction<String, String, String> signed(HeaderRule.Sign sign, Function<String, String> env, LongSupplier now) {
        String account = sign.account().isEmpty() ? required(env, sign.accountEnv()) : sign.account();
        String fixedSalt = sign.saltFile().isEmpty() ? required(env, sign.saltEnv()) : null;
        return (method, path) -> token(sign, account, fixedSalt != null ? fixedSalt : read(sign.saltFile()), now.getAsLong());
    }

    /** 디코더의 오류 메시지에는 salt의 글자가 담기므로 형식을 먼저 확인하고 원인을 버린다. */
    private static byte[] key(String encoding, String salt) {
        Pattern form = ENCODED.get(encoding);
        if (form != null && !form.matcher(salt).matches()) throw new IllegalStateException("The salt is not " + encoding + " text");
        byte[] key = switch (encoding) {
            case "hex" -> HexFormat.of().parseHex(salt);
            case "base64" -> Base64.getDecoder().decode(salt);
            default -> salt.getBytes(StandardCharsets.UTF_8);
        };
        if (key.length == 0) throw new IllegalStateException("The salt is empty");
        return key;
    }

    static String token(HeaderRule.Sign sign, String account, String salt, long nowMillis) {
        byte[] key = key(sign.saltEncoding(), salt);
        String algorithm = sign.algorithm();
        long issued = nowMillis / 1000;
        if (algorithm.startsWith("jwt-")) {
            String bits = algorithm.substring(algorithm.length() - 3);
            var url = Base64.getUrlEncoder().withoutPadding();
            String header = "{\"alg\":\"HS" + bits + "\",\"typ\":\"JWT\"}";
            String expires = sign.expiresInSeconds() > 0 ? ",\"exp\":" + (issued + sign.expiresInSeconds()) : "";
            String payload = "{\"sub\":\"" + json(account) + "\",\"iat\":" + issued + expires + sign.claims() + "}";
            String body = url.encodeToString(header.getBytes(StandardCharsets.UTF_8)) + "." + url.encodeToString(payload.getBytes(StandardCharsets.UTF_8));
            return body + "." + url.encodeToString(hmac("HmacSHA" + bits, key, body));
        }
        long unit = sign.milliseconds() ? 1000 : 1;
        var values = new java.util.HashMap<>(Map.of("account", account, "issuedAt", Long.toString(issued * unit),
                "expiresAt", Long.toString((issued + sign.expiresInSeconds()) * unit), "salt", salt));
        String message = fill(sign.message(), values);
        String bits = algorithm.substring(algorithm.indexOf("sha") + 3);
        byte[] digest = algorithm.startsWith("hmac-") ? hmac("HmacSHA" + bits, key, message) : hash("SHA-" + bits, message);
        values.put("signature", switch (sign.encoding()) {
            case "base64" -> Base64.getEncoder().encodeToString(digest);
            case "base64url" -> Base64.getUrlEncoder().withoutPadding().encodeToString(digest);
            default -> HexFormat.of().formatHex(digest);
        });
        return fill(sign.token(), values);
    }

    /** 한 번만 바꾼다. 계정에 {salt} 같은 글자가 있어도 다시 바꾸지 않는다. */
    private static String fill(String text, Map<String, String> values) {
        return PLACEHOLDER.matcher(text).replaceAll(m -> java.util.regex.Matcher.quoteReplacement(values.getOrDefault(m.group(1), m.group())));
    }

    private static String json(String text) {
        var out = new StringBuilder();
        for (char c : text.toCharArray()) {
            if (c == '"' || c == '\\') out.append('\\').append(c);
            else if (c < 0x20) out.append(String.format("\\u%04x", (int) c));
            else out.append(c);
        }
        return out.toString();
    }

    private static byte[] hmac(String algorithm, byte[] key, String message) {
        try {
            var mac = Mac.getInstance(algorithm);
            mac.init(new SecretKeySpec(key, algorithm));
            return mac.doFinal(message.getBytes(StandardCharsets.UTF_8));
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException(e);
        }
    }

    private static byte[] hash(String algorithm, String message) {
        try {
            return MessageDigest.getInstance(algorithm).digest(message.getBytes(StandardCharsets.UTF_8));
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException(e);
        }
    }
}
