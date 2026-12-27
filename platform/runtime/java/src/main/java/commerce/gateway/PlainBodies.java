package commerce.gateway;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.File;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.StandardCopyOption;
import java.util.List;
import org.springframework.http.HttpInputMessage;
import org.springframework.http.HttpOutputMessage;
import org.springframework.http.MediaType;
import org.springframework.http.converter.AbstractHttpMessageConverter;

/** 생성한 코드가 쓰지만 Spring에는 없거나 스펙과 다르게 읽는 본문. */
final class PlainBodies {
    private PlainBodies() {}

    /** 파일을 본문으로 주고받는다. 응답은 임시 파일로 받고, 받은 쪽이 다 쓰면 지운다. */
    static final class FileBody extends AbstractHttpMessageConverter<File> {
        FileBody() {
            super(MediaType.ALL);
        }

        @Override
        protected boolean supports(Class<?> type) {
            return type == File.class;
        }

        @Override
        protected File readInternal(Class<? extends File> type, HttpInputMessage input) throws IOException {
            var file = Files.createTempFile("download-", ".tmp");
            try {
                Files.copy(input.getBody(), file, StandardCopyOption.REPLACE_EXISTING);
                return file.toFile();
            } catch (IOException | RuntimeException e) {
                Files.deleteIfExists(file);
                throw e;
            }
        }

        @Override
        protected Long getContentLength(File file, MediaType type) {
            return file.length();
        }

        @Override
        protected void writeInternal(File file, HttpOutputMessage output) throws IOException {
            Files.copy(file.toPath(), output.getBody());
        }
    }

    /** JSON 문자열 하나인 응답은 따옴표를 풀어 글이나 base64로 적은 바이트로 읽는다. JSON이라고 답하고 따옴표 없는 글을 보내는 서버가 있어, 읽지 못하면 받은 그대로 둔다. */
    static final class JsonText extends AbstractHttpMessageConverter<Object> {
        private final ObjectMapper json;

        JsonText(ObjectMapper json) {
            super(MediaType.APPLICATION_JSON, new MediaType("application", "*+json"));
            this.json = json;
        }

        @Override
        protected boolean supports(Class<?> type) {
            return type == String.class || type == byte[].class;
        }

        @Override
        public boolean canRead(Class<?> type, MediaType media) {
            return media != null && super.canRead(type, media);
        }

        @Override
        protected boolean canWrite(MediaType type) {
            return false;
        }

        @Override
        protected Object readInternal(Class<?> type, HttpInputMessage input) throws IOException {
            byte[] body = input.getBody().readAllBytes();
            try {
                return json.readValue(body, type);
            } catch (JsonProcessingException e) {
                return type == String.class ? new String(body, StandardCharsets.UTF_8) : body;
            }
        }

        @Override
        protected void writeInternal(Object value, HttpOutputMessage output) {
            throw new UnsupportedOperationException();
        }
    }

    static List<AbstractHttpMessageConverter<?>> all(ObjectMapper json) {
        return List.of(new JsonText(json), new FileBody());
    }
}
