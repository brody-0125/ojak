package commerce.gateway;

import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.IOException;

/** JSON 이벤트를 생성된 타입으로 읽는다. 모르는 필드는 넘기고, 필수 필드가 없으면 실패시켜 실패 토픽으로 보내게 한다. */
public final class EventJson {
    private EventJson() {}

    public static <T> T read(ObjectMapper json, byte[] body, Class<T> type) throws IOException {
        var tree = json.readTree(body);
        var config = json.getDeserializationConfig();
        for (var property : config.introspect(config.constructType(type)).findProperties()) {
            if (property.isRequired() && !tree.hasNonNull(property.getName())) throw new IOException(type.getSimpleName() + " is missing a required field: " + property.getName());
        }
        // StrictJson과 같은 설정. 복사하지 않도록 reader에 켠다.
        return Required.check(json, json.readerFor(type)
                .with(DeserializationFeature.FAIL_ON_NULL_FOR_PRIMITIVES, DeserializationFeature.READ_UNKNOWN_ENUM_VALUES_USING_DEFAULT_VALUE)
                .without(DeserializationFeature.ACCEPT_FLOAT_AS_INT)
                .<T>readValue(tree));
    }
}
