package commerce.gateway;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.IOException;
import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Method;
import java.lang.reflect.Modifier;
import java.lang.reflect.Type;
import java.util.function.Supplier;
import org.apache.kafka.clients.consumer.ConsumerRecord;
import org.springframework.kafka.support.converter.MessagingMessageConverter;

/**
 * listener의 @Payload 타입이 생성된 이벤트면 바이트를 그 객체로 바꾼다. byte[]와 다른 타입은 Spring의 기본 동작을 따른다.
 * 토픽의 본문과 실패 토픽으로 보내는 바이트는 바뀌지 않는다.
 */
public class EventMessageConverter extends MessagingMessageConverter {
    private final Supplier<ObjectMapper> json;

    public EventMessageConverter(Supplier<ObjectMapper> json) {
        this.json = json;
    }

    @Override
    protected Object extractAndConvertValue(ConsumerRecord<?, ?> record, Type type) {
        if (record.value() instanceof byte[] body && type instanceof Class<?> target && !target.isArray()) {
            Method parse = parser(target);
            try {
                if (parse != null) return parse.invoke(null, (Object) body);
                if (target.getPackageName().endsWith(".events.generated")) return EventJson.read(json.get(), body, target);
            } catch (IOException | IllegalAccessException | InvocationTargetException e) {
                // MessageConversionException은 다시 시도하지 않는다. 바이트로 받을 때처럼 정한 횟수만큼 시도하도록 다른 예외로 던진다.
                throw new IllegalStateException("Cannot read the event as " + target.getSimpleName(), e);
            }
        }
        return super.extractAndConvertValue(record, type);
    }

    /** Protobuf가 만든 타입의 parseFrom(byte[]) */
    private static Method parser(Class<?> type) {
        try {
            Method method = type.getMethod("parseFrom", byte[].class);
            return Modifier.isStatic(method.getModifiers()) && type.isAssignableFrom(method.getReturnType()) ? method : null;
        } catch (NoSuchMethodException e) {
            return null;
        }
    }
}
