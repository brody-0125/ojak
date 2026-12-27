package commerce.gateway;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.introspect.BeanPropertyDefinition;
import com.fasterxml.jackson.databind.exc.MismatchedInputException;
import java.io.IOException;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/** 읽은 값의 안쪽까지 필수 필드가 있는지 본다. 생성한 Java 타입은 없는 필드를 null로 둔다. Kotlin 타입은 생성자가 확인하므로 보지 않는다. */
final class Required {
    private static final Map<Class<?>, List<BeanPropertyDefinition>> FIELDS = new ConcurrentHashMap<>();

    private Required() {}

    static <T> T check(ObjectMapper json, T value) throws IOException {
        walk(json, value);
        return value;
    }

    private static void walk(ObjectMapper json, Object value) throws IOException {
        if (value instanceof java.util.Collection<?> items) for (var item : items) walk(json, item);
        else if (value instanceof Map<?, ?> map) for (var item : map.values()) walk(json, item);
        else if (value != null) for (var field : FIELDS.computeIfAbsent(value.getClass(), type -> fields(json, type))) {
            var child = field.getAccessor().getValue(value);
            if (child == null && field.isRequired()) throw MismatchedInputException.from(null, value.getClass(), value.getClass().getSimpleName() + " is missing a required field: " + field.getName());
            walk(json, child);
        }
    }

    private static List<BeanPropertyDefinition> fields(ObjectMapper json, Class<?> type) {
        boolean plain = type.isEnum() || type.isArray() || type.getName().startsWith("java.") || com.fasterxml.jackson.core.TreeNode.class.isAssignableFrom(type)
                || java.util.Arrays.stream(type.getAnnotations()).anyMatch(a -> a.annotationType().getName().equals("kotlin.Metadata"));
        if (plain) return List.of();
        var config = json.getSerializationConfig();
        var found = config.introspect(config.constructType(type)).findProperties().stream().filter(p -> p.getAccessor() != null).toList();
        found.forEach(p -> p.getAccessor().fixAccess(true));
        return found;
    }
}
