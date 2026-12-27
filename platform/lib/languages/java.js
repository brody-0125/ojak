// Java(Spring)의 생성 규칙
import { existsSync, globSync, readFileSync } from 'node:fs';
import { jvmPlace } from '../modules.js';
import { deepNames } from '../parameters.js';
import { apiPackage, classAt, eventPackage, jvmEvents, outputOf, ownedOf, packageOf } from '../places.js';
import { HEAD, JVM_TYPES, NOT_PUBLIC, OUTBOX, POLICY, camel, constant, keyOf, messageOf, once, Pascal, quote, receiveTitle, runtime, sendTitle } from './common.js';
import { dependency, springRequires, unsupportedBoot, usesMaven } from './spring.js';

const { package: GATEWAY, artifact, version } = runtime.java;
const javaTopics = (p, e) => `package ${eventPackage(p)};

/** ${HEAD} */
public final class Topics {
${e.topics.map((t) => `    public static final String ${constant(t.name)} = "${t.id}";`).join('\n')}

    private Topics() {}
}
`;
const javaProperties = (e) => `# ${HEAD}
spring.kafka.consumer.group-id=${e.group}
spring.kafka.producer.compression-type=${e.compression}
ojak.events.attempts=${e.attempts}
ojak.events.dead-letter=${e.deadLetter}
`;

const javaBean = (p, s) => `    @Bean
    ${Pascal(s)}Api ${camel(s)}Api(@Value("\${clients.${s}}") String url) {
        return new ${Pascal(s)}Api(new ${apiPackage(p, s)}.ApiClient(http(url, ${apiPackage(p, s)}.CallPolicies.ALL)).setBasePath(ServiceHttp.address(url)));
    }`;
const ROOT_PACKAGE = (p, s) => packageOf(p, s).replace(/\.client$/, '');
/** 다른 모듈에 만드는 서비스는 연결 설정 클래스도 그 모듈에 따로 둔다. */
const ownedPath = (p, s) => ownedOf(p, s) ?? `${outputOf(p, s)}/${ROOT_PACKAGE(p, s).replaceAll('.', '/')}/adapter/${p.places[s]?.output ? Pascal(s) : ''}ClientConfiguration.java`;
const ownedText = (p, path, services) => {
  const at = classAt(path, services.map((s) => outputOf(p, s)), '.java');
  return `package ${at.package};

${services.map((s) => `import ${apiPackage(p, s)}.api.${Pascal(s)}Api;`).sort().join('\n')}
import ${GATEWAY}.CallPolicy;
import ${GATEWAY}.ServiceHttp;
import java.util.List;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.web.client.RestClient;

/**
 * This file is owned by this project. Regeneration does not change it.
 * Call the APIs through RemoteException.call("${services[0]}", ...). Its kind tells whether the service rejected the request, did not respond, or sent a response that differs from the contract.
 */
@Configuration
class ${at.name} {
    private final RestClient.Builder builder;
    private final String key;

    ${at.name}(RestClient.Builder builder, @Value("\${service.key}") String key) {
        this.builder = builder;
        this.key = key;
    }

    private RestClient http(String url, List<CallPolicy> policies) {
        return ServiceHttp.client(builder, key, url, policies);
    }

${services.map((s) => javaBean(p, s)).join('\n\n')}
}
`;
};

const eventImport = (t, at) => (t.type === 'JSON' ? `${at}.${t.name}` : `${/^option java_package = "([\w.]+)"/m.exec(t.content)?.[1] ?? /^package ([\w.]+)/m.exec(t.content)[1]}.${messageOf(t.content)}`);
/** 이벤트의 타입 이름과 import. 버전만 다른 Protobuf 메시지처럼 이름이 같은 타입이 있으면 import하지 않고 패키지까지 적는다. */
function eventNames(topics, at) {
  const short = (t) => (t.type === 'JSON' ? t.name : messageOf(t.content)), same = (t) => topics.filter((o) => short(o) === short(t)).length > 1;
  return { type: (t) => (same(t) ? eventImport(t, at) : short(t)), imports: topics.filter((t) => !same(t)).map((t) => eventImport(t, at)) };
}

/** JSON은 서비스의 ObjectMapper로 쓰고, Protobuf는 메시지가 스스로 바이트를 만든다. */
export function springSend(p, { topics, at, kotlin }) {
  const end = kotlin ? '' : ';', json = topics.some((t) => t.type === 'JSON'), name = `${Pascal(p.name)}EventPublisher`, template = kotlin ? 'KafkaTemplate<String, ByteArray>' : 'KafkaTemplate<String, byte[]>';
  const { type: eventType, imports: types } = eventNames(topics, at);
  const imports = [...types, `${at}.Topics`, `${GATEWAY}.EventRecord`, json && 'com.fasterxml.jackson.databind.ObjectMapper', json && !kotlin && 'com.fasterxml.jackson.core.JsonProcessingException', 'java.time.Instant', 'java.util.UUID', 'org.springframework.kafka.core.KafkaTemplate', 'org.springframework.stereotype.Component'].filter(Boolean).sort().map((i) => `import ${i}${end}`).join('\n');
  const key = (t) => keyOf(t, (k) => (kotlin ? `event.${k}` : `event.get${Pascal(k)}()`), (value) => (kotlin ? `${value}.toString()` : `String.valueOf(${value})`)) ?? '"<key>"', body = (t) => (t.type === 'JSON' ? 'json.writeValueAsBytes(event)' : 'event.toByteArray()'), note = OUTBOX.map((l) => `        // ${l}`).join('\n');
  const record = (t) => `kafka.send(EventRecord.of("${p.name}", UUID.randomUUID().toString(), Topics.${constant(t.name)}, ${key(t)}, ${body(t)}, Instant.now())).${kotlin ? 'get' : 'join'}()${end}`;
  const methods = topics.map((t) => (kotlin ? `    fun ${lowerFirst(t.name)}(event: ${eventType(t)}) {\n${note}\n        ${record(t)}\n    }` : `    void ${lowerFirst(t.name)}(${eventType(t)} event)${t.type === 'JSON' ? ' throws JsonProcessingException' : ''} {\n${note}\n        ${record(t)}\n    }`)).join('\n\n');
  const open = kotlin ? `@Component\nclass ${name}(private val kafka: ${template}${json ? ', private val json: ObjectMapper' : ''}) {`
    : `@Component\nclass ${name} {\n    private final ${template} kafka;\n${json ? '    private final ObjectMapper json;\n' : ''}\n    ${name}(${template} kafka${json ? ', ObjectMapper json' : ''}) {\n        this.kafka = kafka;\n${json ? '        this.json = json;\n' : ''}    }\n`;
  return `${sendTitle(topics)}\n${imports}\n\n${open}\n${methods}\n}`;
}

/** Protobuf는 원본 바이트를 받아 풀고, JSON은 필수 필드를 확인하며 읽는다. */
export function springReceive(p, { topics, first, at, kotlin }) {
  const end = kotlin ? '' : ';', { type, imports: types } = eventNames(topics, at);
  const read = (t) => (t.type === 'JSON' ? `EventJson.read(json, body, ${type(t)}${kotlin ? '::class.java' : '.class'})` : `${type(t)}.parseFrom(body)`);
  const methods = topics.map((t) => (kotlin
    ? `    @KafkaListener(topics = [Topics.${constant(t.name)}])\n    fun ${lowerFirst(t.name)}(@Header("ce_id") id: ByteArray, @Payload body: ByteArray) {\n        val event = ${read(t)}\n        // ${once('id')}\n    }`
    : `    @KafkaListener(topics = Topics.${constant(t.name)})\n    void ${lowerFirst(t.name)}(@Header("ce_id") byte[] id, @Payload byte[] body) throws IOException {\n        var event = ${read(t)};\n        // ${once('id')}\n    }`)).join('\n\n');
  const json = topics.some((t) => t.type === 'JSON');
  const imports = [...types, `${at}.Topics`, json && `${GATEWAY}.EventJson`, json && 'com.fasterxml.jackson.databind.ObjectMapper', !kotlin && 'java.io.IOException',
    'org.springframework.kafka.annotation.KafkaListener', 'org.springframework.messaging.handler.annotation.Header', 'org.springframework.messaging.handler.annotation.Payload', first && 'org.springframework.stereotype.Component'].filter(Boolean).sort().map((i) => `import ${i}${end}`).join('\n');
  const name = `${Pascal(p.name)}EventConsumer`;
  const open = !json ? `@Component\nclass ${name} {` : kotlin ? `@Component\nclass ${name}(private val json: ObjectMapper) {` : `@Component\nclass ${name} {\n    private final ObjectMapper json;\n\n    ${name}(ObjectMapper json) {\n        this.json = json;\n    }\n`;
  return `${receiveTitle(first, topics)}\n${imports}\n\n${first ? `${open}\n${methods}\n}` : methods}`;
}
const lowerFirst = (name) => name[0].toLowerCase() + name.slice(1);

const eventFolder = (p) => `java/${eventPackage(p).replaceAll('.', '/')}`;
const eventLayout = (p) => {
  const events = jvmEvents(p);
  return { events, eventCode: `${events}/${eventFolder(p)}` };
};
/** null을 보낼지는 서비스의 Jackson 설정이 아니라 스펙이 정한다. 생성기는 필수 필드에 ALWAYS를 적지만 선택 필드는 설정을 따르게 한다. */
export const withoutNulls = (text) => text.replaceAll('JsonInclude.Include.USE_DEFAULTS', 'JsonInclude.Include.NON_NULL');
/** deepObject로 보내는 map은 이름[키]로 보낸다. 생성기는 키만 보낸다. */
const deepMaps = (text, deep) => text.replace(/^( *)localVarQueryParams\.putAll\(apiClient\.parameterToMultiValueMap\(null, ("(?:[^"\\]|\\.)*"), (\w+)\)\);$/gm, (line, indent, name, value, at) => (deep.has(`${/invokeAPI\("(.*?)"/.exec(text.slice(at))?.[1]} ${JSON.parse(name)}`) && new RegExp(`Map<String, [\\w<>, ]+> ${value}[,)]`).test(text) ? `${indent}if (${value} != null) ${value}.forEach((key, value) -> localVarQueryParams.add(${name} + "[" + key + "]", apiClient.parameterToString(value)));` : line));
// 넣지 않은 선택 필드는 보내지 않는다. 배열을 빈 배열로 채우면 받는 쪽은 모두 지우라는 뜻으로 읽을 수 있다.
const common = { useJakartaEe: true, openApiNullable: false, containerDefaultToNull: true, hideGenerationTimestamp: true, dateLibrary: 'java8', enumUnknownDefaultCase: true };

const signed = (s) => (s ? `new HeaderRule.Sign(${[s.account, s.accountEnv, s.saltEnv, s.saltFile, s.saltEncoding, s.algorithm].map(quote).join(', ')}, ${s.expiresInSeconds}, ${s.milliseconds}, ${[s.message, s.token, s.encoding, s.claims].map(quote).join(', ')}, ${s.perRequest})` : 'null');

export default {
  files: ['build.gradle', 'build.gradle.kts', 'pom.xml'],
  init: (dir, options) => jvmPlace(dir, options, 'java'),
  layout: (p) => ({ api: (s) => `${outputOf(p, s)}/${apiPackage(p, s).replaceAll('.', '/')}`, ...eventLayout(p) }),
  api: (p, s) => ({ generatorName: 'java', library: 'restclient', globalProperty: { models: '', apis: '', supportingFiles: '', modelDocs: 'false', apiDocs: 'false', modelTests: 'false', apiTests: 'false' },
    additionalProperties: { invokerPackage: apiPackage(p, s), apiPackage: `${apiPackage(p, s)}.api`, modelPackage: `${apiPackage(p, s)}.model`, ...common } }),
  taken: (name) => JVM_TYPES.includes(name) || name === 'Object',
  models: (p) => ({ generatorName: 'java', library: 'restclient', globalProperty: { models: '', modelDocs: 'false', modelTests: 'false' },
    additionalProperties: { modelPackage: eventPackage(p), invokerPackage: eventPackage(p), ...common } }),
  installApi({ p, copy, edit }, a, to) {
    const from = `${a.out}/src/main/java/${apiPackage(p, a.service).replaceAll('.', '/')}`;
    copy(from, to);
    for (const file of globSync('model/**/*.java', { cwd: from })) edit(`${to}/${file}`, withoutNulls);
    const deep = deepNames(a.doc);
    if (deep.size) for (const file of globSync('api/**/*.java', { cwd: from })) edit(`${to}/${file}`, (text) => deepMaps(text, deep));
  },
  installEvents({ p, copy, put, edit }, to, { events, models, protos }) {
    const folder = eventFolder(p), from = `${models}/src/main/${folder}`, files = events.topics.map((t) => `${t.name}*.java`);
    if (models) { copy(from, `${to}/${folder}`, files); for (const file of globSync(files, { cwd: from })) edit(`${to}/${folder}/${file}`, withoutNulls); }
    for (const t of protos) put(`${to}/proto/${t.file}`, t.content);
    put(`${to}/${folder}/Topics.java`, javaTopics(p, events));
    put(`${to}/resources/ojak-events.properties`, javaProperties(events));
  },
  policyFile: (p, dir, s, rows, headers = []) => ({ path: `${dir}/CallPolicies.java`, text: `package ${apiPackage(p, s)};

import ${GATEWAY}.CallPolicy;${headers.length ? `\nimport ${GATEWAY}.HeaderRule;` : ''}
import java.util.List;

/** ${HEAD} ${POLICY} */
public final class CallPolicies {${headers.length ? `
    private static final List<HeaderRule> HEADERS = List.of(
${headers.map((h) => `        new HeaderRule(${quote(h.name)}, ${quote(h.kind)}, ${quote(h.source)}, ${signed(h.sign)})`).join(',\n')});
` : ''}
    public static final List<CallPolicy> ALL = List.of(
${rows.map((r) => `        new CallPolicy(${quote(r.method)}, ${quote(r.path)}, ${r.timeoutMs}, ${r.attemptMs}, ${r.attempts}${r.headers ? ', HEADERS' : ''})`).join(',\n')});

    private CallPolicies() {}
}
` }),
  ownedPath,
  ownedText,
  requires: (p, root, base, events) => springRequires(p, root, base, ownedPath, events),
  unsupported: unsupportedBoot,
  ownedMark: (s) => `${Pascal(s)}Api`,
  addSnippet: (p, s) => `Code to add to ${ownedPath(p, s)}:\n${javaBean(p, s)}\nAlso add the address of ${s} under clients in application.yml.`,
  receive(p, { topics, first }) {
    return springReceive(p, { topics, first, at: eventPackage(p), kotlin: false });
  },
  send: (p, { topics }) => springSend(p, { topics, at: eventPackage(p), kotlin: false }),
  /** 빌드 파일에 공통 패키지가 없으면 추가할 내용을 알려 준다. */
  missing({ folders, own }) {
    const name = artifact.split(':')[1], builds = folders.flatMap((dir) => globSync(`${own ? '' : '{,*/,*/*/}'}{build.gradle,build.gradle.kts,pom.xml}`, { cwd: dir }).map((f) => `${dir}/${f}`)).filter((f) => existsSync(f));
    return builds.some((f) => new RegExp(`:${name}["':]|>${name}<`).test(readFileSync(f, 'utf8'))) ? undefined : `Add the common package to your build file: ${dependency(`${artifact}:${version}`, usesMaven(folders))}\n${runtime.distribution === 'public' ? 'Add https://jitpack.io to your Maven repositories.' : NOT_PUBLIC}`;
  },
};
