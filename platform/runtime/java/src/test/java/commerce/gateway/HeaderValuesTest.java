package commerce.gateway;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import org.junit.jupiter.api.Test;

/** 네 언어가 같은 토큰을 만드는지 platform/test/header-vectors.tsv로 확인한다. */
class HeaderValuesTest {
    @Test
    void tokensMatchReference() throws IOException {
        for (String line : Files.readAllLines(Path.of("../../test/header-vectors.tsv"))) {
            String[] c = line.split("\t", -1);
            boolean jwt = c[0].startsWith("jwt-");
            var sign = new HeaderRule.Sign(c[3], "", "SALT", "", c[2], c[0], Integer.parseInt(c[5]), c[6].equals("ms"),
                    jwt ? "" : c[8], jwt ? "" : c[9], jwt ? "hex" : c[7], c[10].equals("-") ? "" : c[10], true);
            assertEquals(c[11], HeaderValues.token(sign, c[3], c[1], Long.parseLong(c[4]) * 1000), c[0]);
        }
    }

    @Test
    void badSaltIsRejectedWithoutShowingIt() {
        for (String[] c : new String[][] {{"hex", "secret!"}, {"hex", "abc"}, {"hex", ""}, {"base64", "***"}, {"base64", "abc"}, {"base64", "ab=c"}, {"base64", ""}}) {
            var sign = new HeaderRule.Sign("order", "", "SALT", "", c[0], "hmac-sha256", 0, false, "{account}", "{signature}", "hex", "", false);
            var error = assertThrows(IllegalStateException.class, () -> HeaderValues.token(sign, "order", c[1], 0));
            assertEquals(null, error.getCause());
            assertEquals(false, !c[1].isEmpty() && error.getMessage().contains(c[1]));
        }
    }

    @Test
    void missingValuesStopAtStart() {
        for (var rule : new HeaderRule[] {new HeaderRule("X-A", "env", "MISSING", null), new HeaderRule("X-B", "file", "/no/such/file", null),
                new HeaderRule("X-C", "provider", "unregistered", null)}) {
            assertThrows(IllegalStateException.class, () -> HeaderValues.compile(rule, name -> null, () -> 0));
        }
        var line = new HeaderRule("X-D", "env", "BROKEN", null);
        assertThrows(IllegalStateException.class, () -> HeaderValues.compile(line, name -> "a\nb", () -> 0));
    }
}
