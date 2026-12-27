package commerce.gateway;

import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.JsonMappingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.SerializationFeature;
import com.fasterxml.jackson.databind.json.JsonMapper;
import java.io.IOException;
import java.lang.reflect.Type;
import java.util.List;
import org.springframework.http.HttpInputMessage;
import org.springframework.http.converter.HttpMessageConverter;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.http.converter.json.MappingJackson2HttpMessageConverter;

/**
 * 다른 서비스의 응답과 이벤트를 읽는 설정. 서비스의 ObjectMapper는 바꾸지 않고 복사해 쓴다.
 * 숫자와 boolean이 없으면 0이나 false로 읽지 않고, 정수에 소수가 오면 버리지 않고 실패하며, 모르는 enum 값은 생성한 타입의 unknown 값으로 읽는다.
 * 필드를 더하는 것은 깨지지 않는 변경이므로, 서비스가 모르는 필드를 막아 두었어도 여기서는 무시한다.
 */
final class StrictJson {
    /** Spring Boot 4가 기본으로 쓰는 Jackson 3의 converter. Spring Boot 3에는 없는 클래스라 이름으로 찾는다. */
    private static final String JACKSON_3 = "org.springframework.http.converter.json.JacksonJsonHttpMessageConverter";

    private StrictJson() {}

    /** 서비스에 Jackson 2의 ObjectMapper가 없을 때 쓴다. */
    static ObjectMapper standard() {
        return JsonMapper.builder().findAndAddModules().disable(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES).disable(SerializationFeature.WRITE_DATES_AS_TIMESTAMPS).build();
    }

    static ObjectMapper of(ObjectMapper json) {
        return json.copy()
                .disable(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES)
                .disable(DeserializationFeature.ACCEPT_FLOAT_AS_INT)
                .enable(DeserializationFeature.FAIL_ON_NULL_FOR_PRIMITIVES)
                .enable(DeserializationFeature.READ_UNKNOWN_ENUM_VALUES_USING_DEFAULT_VALUE);
    }

    static void apply(List<HttpMessageConverter<?>> converters) {
        converters.replaceAll(c -> c instanceof MappingJackson2HttpMessageConverter jackson
                ? new Complete(of(jackson.getObjectMapper()))
                : c.getClass().getName().equals(JACKSON_3) ? new Complete(of(standard())) : c);
        converters.stream().filter(MappingJackson2HttpMessageConverter.class::isInstance).map(MappingJackson2HttpMessageConverter.class::cast).findFirst()
                .ifPresent(jackson -> converters.addAll(0, PlainBodies.all(jackson.getObjectMapper())));
    }

    /** 필수 필드가 없는 응답은 읽지 못한 응답으로 알린다. */
    private static final class Complete extends MappingJackson2HttpMessageConverter {
        Complete(ObjectMapper json) {
            super(json);
        }

        @Override
        public Object read(Type type, Class<?> context, HttpInputMessage message) throws IOException {
            return check(super.read(type, context, message), message);
        }

        @Override
        protected Object readInternal(Class<?> type, HttpInputMessage message) throws IOException {
            return check(super.readInternal(type, message), message);
        }

        private Object check(Object value, HttpInputMessage message) throws IOException {
            try {
                return Required.check(getObjectMapper(), value);
            } catch (JsonMappingException e) {
                throw new HttpMessageNotReadableException(e.getMessage(), e, message);
            }
        }
    }
}
