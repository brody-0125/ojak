// GraphQL과 이벤트 모의에 쓸 예시를 계약에서 만든다. 값은 스키마의 example이 있으면 쓰고, 없으면 타입으로 정한다.
import { STATUS_CODES } from 'node:http';
import { buildSchema, getNullableType, GraphQLNonNull, isEnumType, isInterfaceType, isListType, isObjectType, isUnionType } from 'graphql';
import { parse, stringify } from 'yaml';
import { anyType, effectiveParameters, jsonMedia, pointed } from './contracts/openapi.js';
import { messageFormat } from './contracts/asyncapi.js';
import { sampleOf, SAMPLES } from './sample.js';
import { forGenerator } from './safety.js';

/** 기본 scalar와 널리 쓰는 이름의 scalar. 모르는 scalar는 글자로 본다. */
const SCALARS = { Int: 1, Float: 1, Boolean: true, Long: 1, BigInt: 1, BigDecimal: 1, Decimal: 1, Date: SAMPLES.date, DateTime: SAMPLES['date-time'], Timestamp: SAMPLES['date-time'], Time: SAMPLES.time, UUID: SAMPLES.uuid, URL: SAMPLES.uri, URI: SAMPLES.uri, Email: SAMPLES.email, JSON: {}, JSONObject: {} };
/** 자기 자신을 참조하는 타입이 끝없이 펼쳐지지 않게 한다. null이 될 수 있는 자리는 처음 되풀이될 때, 아니면 세 번째에 멈춘다. */
const REPEATS = 3;
/** 서로를 참조하는 타입이 많은 스키마는 펼친 크기가 지수로 커진다. 이보다 많은 객체는 비운다. */
const MAX_OBJECTS = 1000, MAX_DEPTH = 10;
const examples = (title, version, operations) => stringify({ apiVersion: 'seopdari/v1alpha1', kind: 'APIExamples', metadata: { name: title, version }, operations }, { aliasDuplicateObjects: false });

function graphqlValue(type, schema, budget, open = []) {
  const named = getNullableType(type), required = named !== type;
  if (isListType(named)) {
    // 여러 타입이 섞이는 목록은 타입마다 하나씩 넣어, 화면이 타입마다 그리는 모습을 볼 수 있게 한다.
    const inner = getNullableType(named.ofType), each = isUnionType(inner) || isInterfaceType(inner) ? schema.getPossibleTypes(inner) : [named.ofType];
    return each.map((one) => graphqlValue(one, schema, budget, open)).filter((item) => item !== null);
  }
  if (isEnumType(named)) return named.getValues()[0].name;
  if (isUnionType(named) || isInterfaceType(named)) {
    const possible = schema.getPossibleTypes(named), first = possible.find((t) => !open.includes(t.name)) ?? possible[0];
    return first ? graphqlValue(required ? new GraphQLNonNull(first) : first, schema, budget, open) : null;
  }
  if (!isObjectType(named)) return SCALARS[named.name] ?? 'example';
  if (open.filter((name) => name === named.name).length >= (required ? REPEATS : 1) || open.length >= MAX_DEPTH || (budget.left -= 1) < 0) return null;
  return { __typename: named.name, ...Object.fromEntries(Object.values(named.getFields()).map((f) => [f.name, graphqlValue(f.type, schema, budget, [...open, named.name])])) };
}

/** GraphQL 계약 하나의 스키마와 예시. 예시에 request가 없어 어떤 인자로 불러도 답한다. */
export function graphqlMock({ owner, content }) {
  const schema = buildSchema(content), title = `${owner} GraphQL`;
  const roots = [schema.getQueryType(), schema.getMutationType()].filter(Boolean);
  const operations = Object.fromEntries(roots.flatMap((root) => Object.values(root.getFields()).map((f) => {
    const ambiguous = roots.some((other) => other !== root && Object.hasOwn(other.getFields(), f.name));
    const key = ambiguous ? `${root.name}.${f.name}` : f.name;
    return [key, { default: { response: { body: { data: { [f.name]: graphqlValue(f.type, schema, { left: MAX_OBJECTS }) } } } } }];
  })));
  return { service: owner, title, version: '1', schema: `# mockId: ${title} : 1\n${content}`, examples: examples(title, '1', operations) };
}

/** 스키마로 만든 예시 하나 */
export const exampleOf = (schema) => sampleOf(schema, schema) ?? {};

/**
 * 서비스가 발행하는 JSON 이벤트의 AsyncAPI. Protobuf 이벤트는 JSON으로 보내면 구독자가 읽지 못하므로 뺀다.
 * 토픽 이름은 `<서비스>events-<버전>-<operation>`이 되어 실제 토픽에는 섞이지 않는다.
 */
export function eventMock({ owner, content }, contracts) {
  const doc = parse(content), title = `${owner} events`, out = { asyncapi: doc.asyncapi, info: { title, version: String(doc.info.version) }, channels: {}, operations: {} };
  const at = (node) => (node?.$ref?.startsWith('#/') ? pointed(doc, node.$ref) : node);
  for (const [name, operation] of Object.entries(doc.operations ?? {}).filter(([, o]) => o.action === 'send')) {
    const messages = {};
    for (const [id, ref] of Object.entries(at(operation.channel)?.messages ?? {})) {
      const message = at(ref), file = message?.payload?.$ref;
      if ((messageFormat(doc, message) ?? 'json') !== 'json') continue;
      // A missing or incorrect contentType cannot turn a registered Protobuf event into JSON.
      if (message?.name && contracts.some((c) => c.type === 'PROTOBUF' && c.artifactId === message.name)) continue;
      const contract = file?.startsWith('../') ? contracts.find((c) => c.type === 'JSON' && c.file === file.slice(3)) : undefined;
      const schema = contract ? JSON.parse(contract.content) : file?.startsWith('../') ? undefined : at(message?.payload);
      if (!schema) continue;
      const written = (message.examples ?? []).filter((e) => e.payload !== undefined);
      // 스키마는 이벤트 계약 시험이 쓴다. 예시는 스펙에 적힌 것이 있으면 그것을 발행한다.
      // 구독하는 코드는 ce_id가 없는 이벤트를 읽지 않으므로 규칙에 있는 헤더도 넣는다.
      const headers = { ce_id: '{{ uuid() }}', ce_type: at(operation.channel)?.address ?? id, ce_source: owner, ce_time: "{{ now(yyyy-MM-dd'T'HH:mm:ss'Z') }}" };
      messages[id] = { payload: schema, examples: (written.length ? written : [{ name: 'default', payload: sampleOf(contract ? schema : doc, schema) ?? {} }]).map((e) => ({ ...e, headers: { ...headers, ...e.headers } })) };
    }
    if (!Object.keys(messages).length) continue;
    const address = at(operation.channel)?.address, frequency = operation['x-mock-frequency'];
    out.channels[name] = { ...(address && { address }), messages };
    out.operations[name] = { action: 'send', channel: { $ref: `#/channels/${name}` }, ...(frequency && { 'x-mock-frequency': frequency }) };
  }
  if (doc.components?.schemas) out.components = { schemas: doc.components.schemas };
  const prefix = `${title.replace(/[ -]/g, '')}-${out.info.version}`;
  const topics = Object.keys(out.operations).map((name) => `${prefix}-${name}`);
  return topics.length ? { service: owner, title, version: out.info.version, schema: stringify(out, { aliasDuplicateObjects: false }), topics } : undefined;
}

/**
 * 서비스 계정이 읽을 모의 토픽. 자기가 구독(receive)하는 이벤트를 다른 서비스가 발행하는 토픽만이다.
 * contracts는 eventMock과 같고, ASYNCAPI 계약에는 owner와 content가 있어야 한다.
 */
export function mockReaders(contracts) {
  const specs = contracts.filter((c) => c.type === 'ASYNCAPI').map((c) => ({ ...c, doc: parse(c.content) }));
  const addresses = (doc, action) => Object.entries(doc.operations ?? {}).filter(([, o]) => o.action === action)
    .map(([name, o]) => [name, doc.channels?.[o.channel?.$ref?.split('/').at(-1)]?.address]);
  const topics = new Map();
  for (const spec of specs) {
    const mock = eventMock(spec, contracts);
    if (!mock) continue;
    const prefix = `${mock.title.replace(/[ -]/g, '')}-${mock.version}-`;
    for (const [name, address] of addresses(spec.doc, 'send')) {
      const topic = prefix + name;
      if (address && mock.topics.includes(topic)) topics.set(address, [...(topics.get(address) ?? []), { owner: spec.owner, topic }]);
    }
  }
  return Object.fromEntries(specs.map((spec) => [spec.owner, [...new Set(addresses(spec.doc, 'receive').flatMap(([, address]) =>
    (topics.get(address) ?? []).filter((t) => t.owner !== spec.owner).map((t) => t.topic)))].sort()]).filter(([, list]) => list.length));
}

const METHODS = ['get', 'post', 'put', 'patch', 'delete'];
const EXAMPLE = 'default';
// */*로 적은 본문에는 실제로 보낼 형식의 이름을 붙인다. Spring은 문자열이면 글로, 아니면 JSON으로 답한다.
/** 오류 본문의 예시는 여러 상태 코드가 함께 쓰는 스키마에 있어 status가 응답과 다를 수 있다. 응답의 상태 코드로 맞춘다. type이 about:blank면 title은 그 상태 코드의 이름이다(RFC 9457). */
const withStatus = (value, type, status) => (/problem\+json/i.test(type) && /^\d{3}$/.test(status) && typeof value?.status === 'number' ? { ...value, ...(value.type === 'about:blank' && value.title && { title: STATUS_CODES[status] ?? value.title }), status: Number(status) } : value);

const named = (content) => Object.fromEntries(Object.entries(content ?? {}).map(([type, media]) => [anyType(type) ? (typeof media.examples[EXAMPLE].value === 'string' ? 'text/plain' : 'application/json') : type, media]));
/** 모의 서버는 이름이 default인 예시로 답하고 시험한다. 스키마에 있는 예시를 그 모양으로 옮긴다. */
export function withExamples(source, values = {}) {
  // 확장 필드는 모의 서버에 넘기지 않는다.
  const doc = forGenerator(source), at = (node) => (node?.$ref ? pointed(doc, node.$ref) : node), sample = (schema, unused) => sampleOf(doc, schema, { unused }) ?? 'example';
  for (const item of Object.values(doc.paths)) {
    const shared = item.parameters ?? [];
    for (const key of Object.keys(item)) if (!METHODS.includes(key)) delete item[key];
    for (const method of METHODS.filter((m) => item[m])) operation(item[method], shared);
  }
  return doc;

  function parameterSample(p) {
    const override = values[p.name];
    if (override != null) return override; // Already request text.
    const media = p.in === 'query' ? jsonMedia(p.content)?.[1] : undefined;
    const schema = at(media?.schema ?? p.schema);
    const first = (node) => at(Object.values(node.examples ?? {})[0])?.value;
    if (!media) return p.example ?? first(p) ?? schema?.example ?? schema?.examples?.[0] ?? (p.required ? sample(p.schema) : undefined);

    // Keep JSON null distinct from absence. Serialize once, before form coercion or array expansion.
    const given = [p.example, first(p), media.example, first(media), schema?.example, schema?.examples?.[0]]
      .find((value) => value !== undefined);
    return JSON.stringify(given === undefined && p.required ? sample(media.schema) : given);
  }

  function operation(op, shared) {
    op.parameters = effectiveParameters(doc, shared, op.parameters).map((p) => {
      const { example, examples, ...rest } = p;
      const value = parameterSample(p);
      return value === undefined ? rest : { ...rest, examples: { [EXAMPLE]: { value } } };
    });
    if (op.requestBody) op.requestBody = structuredClone(at(op.requestBody));
    for (const content of Object.values(op.requestBody?.content ?? {})) content.examples = { [EXAMPLE]: { value: values[op.operationId] ?? content.example ?? at(Object.values(content.examples ?? {})[0])?.value ?? sample(content.schema, 'readOnly') } };
    if (op.requestBody) op.requestBody.content = named(op.requestBody.content);
    // 오류 응답은 요청할 때 Prefer: code=404처럼 골라 받는다.
    for (const status of Object.keys(op.responses)) {
      const response = op.responses[status] = structuredClone(at(op.responses[status]));
      for (const [type, content] of Object.entries(response.content ?? {})) {
        const given = content.example ?? at(Object.values(content.examples ?? {})[0])?.value;
        content.examples = { [EXAMPLE]: { value: given ?? withStatus(sample(content.schema, 'writeOnly'), type, status) } };
        delete content.example;
      }
      if (response.content) response.content = named(response.content);
    }
  }
}
