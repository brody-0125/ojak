// 생성기가 스펙과 다르게 보내는 파라미터를, 같은 요청이 나가면서 언어마다 맞게 읽는 모양으로 바꾼다. 스펙 파일은 바꾸지 않는다.
import { effectiveParameters, isJson, pointed, target } from './contracts/openapi.js';
import { isNull, listOf, objectFields } from './contracts/unions.js';

const METHODS = ['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace'];
const upper = (word) => word[0].toUpperCase() + word.slice(1);
/** filter[owner][id]를 부르는 이름은 filterOwnerId, filter[created-at]은 filterCreatedAt이다. */
const called = (name) => name.split(/[^\p{L}\p{N}_]+/u).filter(Boolean).map((word, i) => (i ? upper(word) : word)).join('');

/** 객체 파라미터 하나를 실제로 보내는 이름마다 나눈다. 이름을 미리 알 수 없는 map이나 여러 모양 가운데 하나인 객체는 나누지 않는다. */
function flat(doc, parameter, open = []) {
  const { schema, style = 'form', explode = style === 'form', name } = parameter, deep = style === 'deepObject';
  if (parameter.in !== 'query' || !(deep || (style === 'form' && explode)) || (schema?.$ref && open.includes(schema.$ref))) return undefined;
  const fields = objectFields(doc, schema);
  if (!fields || !Object.keys(fields.properties).length) return undefined;
  const found = Object.entries(fields.properties).flatMap(([key, value]) => {
    const { description } = value ?? {}, one = { in: 'query', name: deep ? `${name}[${key}]` : key, required: parameter.required === true && fields.required.includes(key), ...(description && { description }), schema: value };
    if (!objectFields(doc, value)) return [one];
    return deep ? flat(doc, { ...one, style }, [...open, schema.$ref]) ?? [undefined] : [undefined]; // 객체 안의 객체는 deepObject에서만 이름이 정해진다.
  });
  return found.includes(undefined) ? undefined : found;
}
/** content로 적은 파라미터는 JSON 문자열로 보낸다. 생성기는 객체로 읽어 필드를 나누어 보낸다. */
const asText = (parameter) => {
  const [media] = Object.keys(parameter.content ?? {});
  if (!media) return parameter;
  const { content, ...rest } = parameter;
  return { ...rest, description: [rest.description, isJson(media) ? 'Pass JSON text.' : ''].filter(Boolean).join(' '), schema: { type: 'string' } };
};
const date = (one) => ['date', 'date-time'].includes(one?.format);
const plain = ({ format, ...rest }) => ({ ...rest, description: [rest.description, format === 'date' ? 'YYYY-MM-DD' : 'RFC 3339 date and time'].filter(Boolean).join(' ') });
/** TypeScript의 생성 코드는 배열과 헤더에 든 날짜를 스펙의 형식으로 바꾸지 않는다. 보낼 문자열을 받는다. */
const textDates = (doc) => (parameter) => {
  const schema = target(parameter.schema, doc), items = target(schema?.items, doc);
  if (date(items)) return { ...parameter, schema: { ...schema, items: plain(items) } };
  return parameter.in === 'header' && date(schema) ? { ...parameter, schema: plain(schema) } : parameter;
};
/** 헤더로는 null을 보낼 수 없다. 브라우저 앱의 생성 코드는 null을 허용하는 헤더가 있으면 컴파일되지 않으므로, 보낼 수 있는 값만 받는다. */
const sendable = (doc) => (parameter) => {
  const strip = (given) => {
    const schema = target(given, doc), key = listOf(schema);
    if (!schema || !(schema.nullable || [schema.type].flat().includes('null') || schema.enum?.includes(null) || schema[key]?.some((one) => strip(one) !== one))) return given;
    const { nullable, type, ...rest } = schema, types = [type].flat().filter((t) => t && t !== 'null');
    return { ...rest, ...(types.length && { type: types.length > 1 ? types : types[0] }), ...(rest.enum && { enum: rest.enum.filter((v) => v !== null) }), ...(key && { [key]: rest[key].filter((one) => !isNull(one)).map(strip) }) };
  };
  return parameter.in === 'header' ? { ...parameter, schema: strip(parameter.schema) } : parameter;
};
/**
 * Kotlin과 Java의 생성 코드는 파라미터에 바로 적은 enum의 타입 이름을 파라미터의 이름으로 짓는다. 한글 이름이면 LANG을 정하지 않은 CI에서 클래스 파일을 쓰지 못한다.
 * Kotlin에서는 정수 enum의 배열도 컴파일되지 않는다. 이 두 가지는 enum의 값 목록을 빼고 읽는다.
 */
const plainEnums = (doc, language) => (parameter) => {
  const schema = target(parameter.schema, doc), items = target(schema?.items, doc), open = ({ enum: values, const: only, ...rest }) => ({ ...rest, description: [rest.description, `One of ${(values ?? [only]).join(', ')}`].filter(Boolean).join(' ') });
  const korean = /[^\p{ASCII}]/u.test(parameter.name) && (parameter.schema?.enum || parameter.schema?.items?.enum);
  if (korean && schema.enum) return { ...parameter, schema: open(schema) };
  if (items?.enum && (korean || (language === 'kotlin' && [items.type].flat().includes('integer')))) return { ...parameter, schema: { ...schema, items: open(items) } };
  return parameter;
};

/** 여러 타입을 받는 파라미터(3.1의 type: [string, integer])는 보낼 글자를 받는다. 주소에서는 어차피 글자이고, 생성 코드는 타입을 만들지 못한다. */
const oneText = (doc) => (parameter) => {
  const several = (given) => { const one = target(given, doc), kinds = one?.[listOf(one)]?.filter((s) => !isNull(s)).map((s) => target(s, doc)) ?? [one?.type].flat().filter((t) => t && t !== 'null').map((type) => ({ type })); return kinds.length > 1 && kinds.every(({ type }) => ['string', 'integer', 'number', 'boolean'].includes(type)); };
  const schema = target(parameter.schema, doc), text = (one) => ({ type: 'string', ...(one.description && { description: one.description }) });
  return several(schema) ? { ...parameter, schema: text(schema) } : several(schema?.items) ? { ...parameter, schema: { ...schema, items: text(schema.items) } } : parameter;
};

/** 날짜 하나나 날짜의 배열과 map만 돌려주는 응답은 Date라고 적힌 문자열이 된다. 받은 그대로 문자열로 적는다. */
const textResponses = (doc, responses, onRecursive) => Object.fromEntries(Object.entries(responses ?? {}).map(([status, given]) => {
  const response = target(given, doc), bare = (schema, onCycle, open = new Set()) => {
    let one = schema;
    // Resolve reference chains without losing the original reference on a cycle.
    const aliases = new Set();
    while (one?.$ref) {
      if (aliases.has(one)) { onCycle(schema.$ref); return schema; }
      aliases.add(one);
      one = pointed(doc, one.$ref);
    }
    if (open.has(one)) { onCycle(schema.$ref); return schema; }
    if (date(one)) return plain(one);
    const inner = ['items', 'additionalProperties'].find((key) => one?.[key] && typeof one[key] === 'object');
    if (!inner || one.properties) return schema;
    open.add(one);
    const child = bare(one[inner], onCycle, open);
    open.delete(one);
    return child === one[inner] ? schema : { ...one, [inner]: child };
  };
  return [status, response?.content ? { ...response, content: Object.fromEntries(Object.entries(response.content).map(([type, media]) => [type, { ...media, ...(media?.schema && { schema: bare(media.schema, (ref) => onRecursive?.({ status, mediaType: type, ref })) }) }])) } : given];
}));

/** 언어마다 다르게 고치는 파라미터. 브라우저 앱은 orval로 만든다. */
const CHANGES = { typescript: [textDates], browser: [sendable], kotlin: [oneText, plainEnums], java: [oneText, plainEnums], rust: [oneText], go: [oneText] };
export function parameters(doc, language, { onRecursiveResponse } = {}) {
  const names = {}, paths = {}, resolve = (p) => target(p, doc);
  // 생성기는 이름에서 한글을 지운다. Go의 메서드는 대문자로 시작해야 밖에서 부르므로 앞에 x를 붙인다.
  const korean = (name) => { if (language && /[^\p{ASCII}]/u.test(name) && /[\p{L}\p{N}]/u.test(name)) names[name] = `${language === 'go' ? 'x' : ''}${called(name)}`; };
  const change = (list) => {
    const given = list.map(resolve).map(asText), whole = new Set(given.map((p) => `${p.in} ${p.name}`));
    given.forEach((p) => korean(p.name));
    const sent = given.flatMap((p) => {
      const parts = flat(doc, p);
      if (!parts || parts.some((one) => whole.has(`query ${one.name}`) && one.name !== p.name)) return [p];
      parts.forEach((one) => { whole.add(`query ${one.name}`); korean(one.name); if (one.name.includes('[')) names[one.name] ??= called(one.name); });
      return parts;
    });
    return (CHANGES[language ?? 'browser'] ?? []).reduce((all, fix) => all.map(fix(doc, language)), sent);
  };
  for (const [path, item] of Object.entries(doc.paths ?? {})) {
    const { parameters: shared = [], ...rest } = item ?? {}, own = { ...rest };
    // 경로에 함께 적은 파라미터는 메서드마다 옮겨, 메서드가 다시 정한 것과 겹치지 않게 한다.
    for (const method of METHODS) if (own[method]) {
      const all = effectiveParameters(doc, shared, own[method].parameters);
      own[method] = { ...own[method], ...(all.length && { parameters: change(all) }), ...(language === 'typescript' && own[method].responses && { responses: textResponses(doc, own[method].responses, (detail) => onRecursiveResponse?.({ ...detail, operation: own[method].operationId ?? `${method.toUpperCase()} ${path}` })) }) };
    }
    paths[path] = own;
  }
  return { doc: { ...doc, ...(doc.paths && { paths }) }, names };
}
/** deepObject로 보내는 파라미터의 `경로 이름`. 나누지 못한 map은 언어별 규칙이 이름[키]로 보내게 한다. */
export const deepNames = (doc) => new Set(Object.entries(doc.paths ?? {}).flatMap(([path, item]) => [item, ...METHODS.map((m) => item?.[m])].flatMap((one) => one?.parameters ?? []).map((p) => target(p, doc)).filter((p) => p?.in === 'query' && p.style === 'deepObject').map((p) => `${path} ${p.name}`)));
