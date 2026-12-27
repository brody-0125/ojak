// Kotlin(Spring)의 생성 규칙. 공통 패키지는 Java와 같은 것을 쓴다.
import { existsSync, globSync, readFileSync } from 'node:fs';
import { mayBeEmpty } from '../bodies.js';
import { jvmPlace } from '../modules.js';
import { deepNames } from '../parameters.js';
import { apiPackage, classAt, eventPackage, jvmEvents, outputOf, ownedOf, packageOf } from '../places.js';
import { HEAD, JVM_TYPES, POLICY, camel, constant, Pascal, quote, runtime } from './common.js';
import java, { springReceive, springSend } from './java.js';
import { springRequires, unsupportedBoot } from './spring.js';

const { package: GATEWAY } = runtime.java;
// Kotlin 문자열은 $를 변수로 읽는다.
const literal = (value) => quote(value).replaceAll('$', '\\$');
const folder = (name) => name.replaceAll('.', '/');
// API 파일의 문자열에 든 $는 모두 글자 그대로 남긴다. API 파일에는 문자열 템플릿이 없다.
export const escapeDollars = (text) => text.replace(/"(?:[^"\\\n]|\\.)*"/g, (s) => s.replace(/\\.|\$/g, (m) => (m === '$' ? '\\$' : m)));

/**
 * null을 보낼지는 서비스의 Jackson 설정이 아니라 스펙이 정한다. 넣지 않은 선택 필드는 보내지 않고, null을 허용하는 필수 필드는 null로 보낸다.
 * 생성기의 Kotlin 코드에는 이 표시가 없어 덧붙인다.
 */
export const withNulls = (text) => text
  .replace(/^( *)(@get:JsonProperty\("(?:[^"\\\n]|\\.)*"\)\n)( *(?:override )?val [^\n]*?: [^\n=]*\?)( = )?/gm, (_, indent, name, field, optional) => `${indent}${name}${indent}@get:JsonInclude(JsonInclude.Include.${optional ? 'NON_NULL' : 'ALWAYS'})\n${field}${optional ?? ''}`)
  .replace(/^import com\.fasterxml\.jackson\.annotation\.JsonProperty$/m, (line, at, all) => (all.includes('@get:JsonInclude(') ? `import com.fasterxml.jackson.annotation.JsonInclude\n${line}` : line));

/** 파라미터의 enum은 스펙의 값으로, 시각은 초까지 적어, map은 키마다 보낸다. 생성기는 Kotlin의 이름과 toString()을 그대로 보낸다. */
export const sentAs = (text, deep = new Set()) => text
  .replace(/^( *)(enum class \w+\(val value: [\w.]+\) \{\n[\s\S]*?),?\n\1\}/gm, '$1$2;\n\n$1    override fun toString(): kotlin.String = value.toString()\n$1}')
  .replace(/(localVariableHeaders\[.*?\] = )this\.toString\(\)/g, '$1parameterText(this)')
  .replace(/(localVariableHeaders\[.*?\] = this\.joinToString\(separator = collectionDelimiter\("\w*"\))\)/g, '$1, transform = ::parameterText)')
  .replace(/^( *)put\("((?:[^"\\]|\\.)*)", toMultiValue\((\w+|`[^`]+`)\.toList\(\), "\w*"\)\)$/gm, (line, indent, name, value, at) => (new RegExp(`[(\\s]${value}: kotlin\\.collections\\.Map<`).test(text) ? `${indent}${value}.forEach { (key, value) -> put(${deep.has(`${/^ +path = "(.*)",$/m.exec(text.slice(at))?.[1]} ${name}`) ? `"${name}[" + key + "]"` : 'key'}, listOf(parameterText(value))) }` : line));

/** 본문이 없을 수 있는 응답은 null로 돌려주고, 있어야 하는데 없으면 스펙과 다른 응답으로 알린다. 생성기는 두 경우 모두 NullPointerException을 낸다. */
export function emptied(text, doc) {
  const empty = mayBeEmpty(doc);
  return text.replace(/^( *fun .*\): )([^\n]+)( \{\n.*WithHttpInfo\(.*\)\n *return result\.body)!!$/gm, (_, open, type, rest, at) => {
    const [, method, path] = /method = RequestMethod\.(\w+),\n *path = "(.*?)",/.exec(text.slice(at)) ?? [];
    return path && empty(method, path) ? `${open}${type}?${rest}` : `${open}${type}${rest} ?: throw org.springframework.web.client.RestClientException("The response has no body")`;
  });
}

/** 연결 코드가 값에 든 +와 중괄호를 인코딩하고, 폼과 파일을 스펙대로 보내게 한다. 생성기는 파일의 경로를 JSON으로 보내고, 폼은 보내지 못한다. */
export const sending = (text) => text
  .replace(/uri\(requestConfig\.path\) \{ builder ->\n[\s\S]*?\n {8}\}/, `uri(requestConfig.path) { builder ->
            val values: MutableMap<String, Any> = requestConfig.params.mapValuesTo(mutableMapOf()) { (_, value) -> parameterText(value) }
            requestConfig.query.forEach { (name, list) ->
                builder.queryParam(name, *list.map { value -> "query.\${values.size}".let { key -> values[key] = value; "{$key}" } }.toTypedArray())
            }
            builder.build(values)
        }`)
  .replace(/when \{\n {12}requestConfig\.headers\[HttpHeaders\.CONTENT_TYPE\] == MediaType\.MULTIPART_FORM_DATA_VALUE -> \{[\s\S]*?\n {12}\}\n/, `when (requestConfig.headers[HttpHeaders.CONTENT_TYPE]) {
            MediaType.MULTIPART_FORM_DATA_VALUE, MediaType.APPLICATION_FORM_URLENCODED_VALUE -> {
                val parts = LinkedMultiValueMap<String, Any>()
                @Suppress("UNCHECKED_CAST")
                (requestConfig.body as Map<String, PartConfig<*>>).forEach { (name, part) ->
                    (part.body as? Iterable<*> ?: listOf(part.body)).filterNotNull().forEach { parts.add(name, partOf(it)) }
                }
                return apply { body(parts) }
            }
`)
  .replace(/\n\ninline fun <reified T: ?Any> parseDateToQueryString/, `

private fun partOf(value: Any): Any = when (value) {
    is java.io.File -> org.springframework.core.io.FileSystemResource(value)
    is Number, is Boolean, is Enum<*>, is java.time.temporal.Temporal, is java.util.UUID, is java.net.URI -> parameterText(value)
    else -> value
}

/** RFC 3339 needs the seconds, which toString() leaves out when they are 0. */
fun parameterText(value: Any?): String =
    if (value is java.time.OffsetDateTime) java.time.format.DateTimeFormatter.ISO_OFFSET_DATE_TIME.format(value) else value.toString()

inline fun <reified T: Any> parseDateToQueryString`);

const kotlinTopics = (p, e) => `package ${eventPackage(p)}

/** ${HEAD} */
object Topics {
${e.topics.map((t) => `    const val ${constant(t.name)} = ${literal(t.id)}`).join('\n')}
}
`;
const properties = (e) => `# ${HEAD}
spring.kafka.consumer.group-id=${e.group}
spring.kafka.producer.compression-type=${e.compression}
ojak.events.attempts=${e.attempts}
ojak.events.dead-letter=${e.deadLetter}
`;

const bean = (p, s) => `    @Bean
    fun ${camel(s)}Api(@Value("\\\${clients.${s}}") url: String): ${Pascal(s)}Api =
        ${Pascal(s)}Api(http(url, ${apiPackage(p, s)}.CallPolicies.ALL))`;
const rootPackage = (p, s) => packageOf(p, s).replace(/\.client$/, '');
/** 다른 모듈에 만드는 서비스는 연결 설정 클래스도 그 모듈에 따로 둔다. */
const ownedPath = (p, s) => ownedOf(p, s) ?? `${outputOf(p, s)}/${rootPackage(p, s).replaceAll('.', '/')}/adapter/${p.places[s]?.output ? Pascal(s) : ''}ClientConfiguration.kt`;
const ownedText = (p, path, services) => {
  const at = classAt(path, services.map((s) => outputOf(p, s)), '.kt');
  return `package ${at.package}

${services.map((s) => `import ${apiPackage(p, s)}.apis.${Pascal(s)}Api`).sort().join('\n')}
import ${GATEWAY}.CallPolicy
import ${GATEWAY}.ServiceHttp
import org.springframework.beans.factory.annotation.Value
import org.springframework.context.annotation.Bean
import org.springframework.context.annotation.Configuration
import org.springframework.web.client.RestClient

/**
 * This file is owned by this project. Regeneration does not change it.
 * Call the APIs through RemoteException.call("${services[0]}", ...). Its kind tells whether the service rejected the request, did not respond, or sent a response that differs from the contract.
 */
@Configuration
class ${at.name}(
    private val builder: RestClient.Builder,
    @Value("\\\${service.key}") private val key: String,
) {
    private fun http(url: String, policies: List<CallPolicy>): RestClient =
        ServiceHttp.client(builder.clone().baseUrl(url), key, url, policies)

${services.map((s) => bean(p, s)).join('\n\n')}
}
`;
};

const eventFolder = (p) => `kotlin/${folder(eventPackage(p))}`;
const eventLayout = (p) => {
  const events = jvmEvents(p);
  return { events, eventCode: `${events}/${eventFolder(p)}` };
};
// 빈 문자열이 있는 enum에 이름을 주지 않으면 생성한 enum이 컴파일되지 않는다.
const EMPTY_ENUM = { enumNameMappings: { '': 'EMPTY' } };
const common = { serializationLibrary: 'jackson', useSpringBoot3: true, useJakartaEe: true, dateLibrary: 'java8', enumUnknownDefaultCase: true };

const signed = (s) => (s ? `HeaderRule.Sign(${[s.account, s.accountEnv, s.saltEnv, s.saltFile, s.saltEncoding, s.algorithm].map(literal).join(', ')}, ${s.expiresInSeconds}, ${s.milliseconds}, ${[s.message, s.token, s.encoding, s.claims].map(literal).join(', ')}, ${s.perRequest})` : 'null');

/** deprecated인 API의 생성 함수끼리 서로 불러 경고가 난다. allWarningsAsErrors를 켠 프로젝트에서 막히지 않게 생성 코드 안에서만 끈다. 쓰는 쪽의 경고는 그대로 난다. */
const quiet = (text) => text.replace('@file:Suppress(\n', '@file:Suppress(\n    "DEPRECATION",\n');

export default {
  files: ['build.gradle', 'build.gradle.kts', 'pom.xml'],
  /** 빌드 파일은 Java와 같으므로 Kotlin 소스가 있는지로 가린다. */
  detect: (dir) => globSync('**/src/main/kotlin/**/*.kt', { cwd: dir }).length > 0
    || (!globSync('**/src/main/java/**/*.java', { cwd: dir }).length && ['build.gradle.kts', 'build.gradle'].some((f) => existsSync(`${dir}/${f}`) && /kotlin\(["']jvm["']\)|org\.jetbrains\.kotlin/.test(readFileSync(`${dir}/${f}`, 'utf8')))),
  init: (dir, options) => jvmPlace(dir, options, 'kotlin'),
  layout: (p) => ({ api: (s) => `${outputOf(p, s)}/${folder(apiPackage(p, s))}`, ...eventLayout(p) }),
  api: (p, s) => ({ generatorName: 'kotlin', library: 'jvm-spring-restclient', globalProperty: { models: '', apis: '', supportingFiles: '', modelDocs: 'false', apiDocs: 'false', modelTests: 'false', apiTests: 'false' },
    additionalProperties: { packageName: apiPackage(p, s), ...common }, ...EMPTY_ENUM }),
  taken: (name) => JVM_TYPES.includes(name),
  models: (p) => ({ generatorName: 'kotlin', library: 'jvm-spring-restclient', globalProperty: { models: '', modelDocs: 'false', modelTests: 'false' },
    additionalProperties: { packageName: eventPackage(p), modelPackage: eventPackage(p), ...common }, ...EMPTY_ENUM }),
  installApi({ p, copy, edit }, a, to) {
    const from = `${a.out}/src/main/kotlin/${folder(apiPackage(p, a.service))}`;
    copy(from, to);
    const deep = deepNames(a.doc);
    for (const file of globSync('apis/**/*.kt', { cwd: from })) edit(`${to}/${file}`, (text) => quiet(escapeDollars(emptied(sentAs(text, deep), a.doc))));
    edit(`${to}/infrastructure/ApiClient.kt`, sending);
    edit(`${to}/infrastructure/Serializer.kt`, (text) => `@file:Suppress("DEPRECATION")\n\n${text}`);
    edit(`${to}/infrastructure/ApiAbstractions.kt`, (text) => text.replace('{ item -> "$item" }', '{ item -> parameterText(item) }'));
    for (const file of globSync('models/**/*.kt', { cwd: from })) edit(`${to}/${file}`, withNulls);
  },
  installEvents({ p, copy, put, edit }, to, { events, models, protos }) {
    const from = `${models}/src/main/${eventFolder(p)}`, files = events.topics.map((t) => `${t.name}*.kt`);
    if (models) { copy(from, `${to}/${eventFolder(p)}`, files); for (const file of globSync(files, { cwd: from })) edit(`${to}/${eventFolder(p)}/${file}`, withNulls); }
    for (const t of protos) put(`${to}/proto/${t.file}`, t.content);
    put(`${to}/${eventFolder(p)}/Topics.kt`, kotlinTopics(p, events));
    put(`${to}/resources/ojak-events.properties`, properties(events));
  },
  policyFile: (p, dir, s, rows, headers = []) => ({ path: `${dir}/CallPolicies.kt`, text: `package ${apiPackage(p, s)}

import ${GATEWAY}.CallPolicy${headers.length ? `\nimport ${GATEWAY}.HeaderRule` : ''}

/** ${HEAD} ${POLICY} */
object CallPolicies {${headers.length ? `
    private val HEADERS: List<HeaderRule> = listOf(
${headers.map((h) => `        HeaderRule(${literal(h.name)}, ${literal(h.kind)}, ${literal(h.source)}, ${signed(h.sign)}),`).join('\n')}
    )
` : ''}
    val ALL: List<CallPolicy> = listOf(
${rows.map((r) => `        CallPolicy(${literal(r.method)}, ${literal(r.path)}, ${r.timeoutMs}, ${r.attemptMs}, ${r.attempts}${r.headers ? ', HEADERS' : ''}),`).join('\n')}
    )
}
` }),
  ownedPath,
  ownedText,
  requires: (p, root, base, events) => springRequires(p, root, base, ownedPath, events),
  unsupported: unsupportedBoot,
  ownedMark: (s) => `${Pascal(s)}Api`,
  addSnippet: (p, s) => `Code to add to ${ownedPath(p, s)}:\n${bean(p, s)}\nAlso add the address of ${s} under clients in application.yml.`,
  receive(p, { topics, first }) {
    return springReceive(p, { topics, first, at: eventPackage(p), kotlin: true });
  },
  send: (p, { topics }) => springSend(p, { topics, at: eventPackage(p), kotlin: true }),
  missing: java.missing,
};
