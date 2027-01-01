// 사용 서비스가 ojak.yaml에 적은 필드만 남긴다. 생성 코드와 버전 비교가 같은 규칙을 쓴다.
// 필드 목록은 'name', 'skus[].price'처럼 적고, 전부 쓰면 all이라고 적는다. 목록에서 일부를 빼는 문법은 두지 않는다.
import protobuf from 'protobufjs';
import { fail, naming } from '../fail.js';
import { didYouMean } from '../discovery/near.js';
import { isJson, KINDS, pointed, successes } from './openapi.js';
import { withoutCondition } from './unions.js';

export const ALL = 'all';
/** 이름에는 점, 대괄호, 앞뒤 공백을 빼고 무엇이든 쓴다. 한글 이름과 @type 같은 이름도 고를 수 있다. 빼는 문법으로 오해하는 -name과 !name은 받지 않는다. */
const NAME = String.raw`[^\s.[\]!-][^\s.[\]]*(?: +[^\s.[\]]+)*`;
export const PATH = new RegExp(String.raw`^(\[\]\.?)*${NAME}((\[\])*\.${NAME})*(\[\])*$`);
/** OpenAPI 3.1은 type에 목록을 적을 수 있다. 예: [object, 'null'] */
export const isType = (schema, type) => [schema?.type].flat().includes(type);
/** OpenAPI 3.1에서 null일 수 있는 값은 anyOf: [본문, null]로 적기도 한다. 본문이 하나면 그 본문에 f를 적용하고, 이런 모양이 아니면 undefined다. */
function orNull(schema, f) {
  const key = ['anyOf', 'oneOf'].find((k) => schema?.[k]), bodies = schema?.[key]?.filter((s) => s?.type !== 'null');
  if (bodies?.length !== 1 || bodies.length === schema[key].length || schema.allOf || schema.properties) return undefined;
  return { ...schema, [key]: schema[key].map((s) => (s === bodies[0] ? f(s) : s)) };
}
const pascal = (text) => text[0].toUpperCase() + text.slice(1);

/** ojak.yaml에 적은 값을 읽는다. 아무것도 적지 않았으면 undefined이고, 전체를 쓰는 것으로 보되 ojak check가 알려 준다. */
export function declared(value, where) {
  if (value === undefined || value === null) return undefined;
  if (value === ALL) return ALL;
  if (!Array.isArray(value) || !value.length) fail(`${where}: write a list of the used fields, or all`);
  for (const path of value) if (typeof path !== 'string' || !PATH.test(path)) fail(`${where}: cannot read the field: ${path}. Write it like name or skus[].price`);
  return [...new Set(value)];
}

/** 첫 이름으로 묶는다. 'skus'와 'skus[].price'를 함께 적으면 skus 전체를 쓰는 것이다. */
function groups(fields) {
  const found = new Map();
  for (const path of fields) {
    const [name] = /^[^.[]+/.exec(path) ?? fail(`[] is used on something that is not an array: ${path}`), rest = path.slice(name.length).replace(/^\./, '');
    found.set(name, [...(found.get(name) ?? []), rest]);
  }
  return new Map([...found].map(([name, rest]) => [name, rest.some((r) => !r.replace(/^(\[\])+$/, '')) ? [] : rest]));
}
const items = (fields, at) => fields.map((f) => (f.startsWith('[]') ? f.slice(2).replace(/^\./, '') : fail(`Write array fields with []: ${at}[].${f}`))).filter(Boolean);

/** Protobuf의 order_id를 생성 코드에서는 orderId로 부르므로 같은 이름으로 본다. */
const plain = (name) => name.replaceAll('_', '').toLowerCase();
/** 안쪽 객체에 있는 같은 이름의 필드를 얕은 것부터 찾는다. children은 필드의 스키마와 안쪽 필드 목록을 돌려주고, 스스로를 참조하는 타입은 한 번만 본다. */
function deeper(name, properties, at, children) {
  const found = [], seen = new Set();
  for (let level = [[at, properties]]; level.length && !found.length;) {
    level = level.flatMap(([prefix, fields]) => Object.entries(fields ?? {}).flatMap(([key, field]) => {
      const { schema, properties: more, list = '' } = children(field);
      if (!more || seen.has(schema)) return [];
      seen.add(schema);
      const below = `${prefix}${key}${list}.`;
      const written = Object.keys(more).find((key) => plain(key) === plain(name));
      if (written) found.push(`${below}${written}`);
      return [[below, more]];
    }));
  }
  return found;
}
const nested = (deref) => (field) => {
  let schema = field, list = '';
  // 배열과 참조를 벗긴다. 풀 수 없는 스키마의 안쪽은 찾지 않는다.
  for (let i = 0; i < 20 && schema; i++) {
    if (schema.$ref) { try { schema = deref(schema.$ref); } catch { return {}; } } else if (isType(schema, 'array')) { schema = schema.items; list += '[]'; } else break;
  }
  return { schema, properties: schema?.properties, list };
};
const nestedProto = (type) => (field) => {
  const child = protobuf.types.basic[field.type] === undefined && !field.type.startsWith('google.') ? type.lookup(field.type) : null;
  return child instanceof protobuf.Type ? { schema: child, properties: child.fields, list: field.repeated ? '[]' : '' } : {};
};
const elsewhere = (paths) => ` It is inside another field: ${paths.slice(0, 3).join(', ')}.`;
/** 필드 경로 목록에서 찾지 못한 이름의 안내. 안쪽에만 있으면 그 경로를 알려 준다. */
export const fieldHint = (name, paths) => { const found = paths.filter((path) => plain(path).endsWith(`.${plain(name)}`)); return found.length ? elsewhere(found) : didYouMean(name, paths); };
/** 적은 이름이 안쪽에만 있으면 그 경로를 알려 준다. */
const hint = (at, name, properties, children) => {
  const [first, ...more] = deeper(name, properties, at, children);
  return first ? elsewhere([first, ...more]) : didYouMean(name, Object.keys(properties ?? {}));
};
const missing = (at, name, properties, children) => fail(`This field is not in the spec: ${at}${name}.${hint(at, name, properties, children)} Available fields: ${Object.keys(properties ?? {}).map((k) => `${at}${k}`).join(', ')}`);

/** allOf로 합친 객체를 하나의 객체로 편다. 필드를 고르려면 어느 필드가 있는지 알아야 한다. 필수 필드만 다르게 적은 것 말고는 oneOf와 anyOf를 펴지 않는다. */
function flatten(given, deref, at) {
  const schema = withoutCondition(given);
  if (!schema?.allOf) return schema;
  const { allOf, ...own } = schema, properties = {}, required = new Set();
  for (const part of [...allOf, own]) {
    const one = flatten(part.$ref ? deref(part.$ref) : part, deref, at);
    if (one.oneOf || one.anyOf || (one.type && !isType(one, 'object'))) return schema;
    for (const [name, child] of Object.entries(one.properties ?? {})) {
      if (Object.hasOwn(properties, name) && JSON.stringify(properties[name]) !== JSON.stringify(child)) fail(`${at}${name} is defined differently in the parts of allOf, so fields cannot be picked. Write all`);
      properties[name] = child;
    }
    for (const name of one.required ?? []) required.add(name);
  }
  const { example, examples, ...rest } = own;
  return { ...rest, type: 'object', properties, required: [...required] };
}
const unresolved = () => fail('This schema refers to another schema, so fields cannot be picked. Write all');

/** 객체에서 적은 필드만 고른다. 고른 필드의 안쪽은 inner가 줄인다. */
function pick(combined, fields, at, inner, deref = unresolved) {
  const schema = flatten(combined, deref, at);
  if (schema.allOf || schema.oneOf || schema.anyOf) fail(`${at.replace(/\.$/, '') || 'This response'} is a schema combined with allOf, oneOf or anyOf, so fields cannot be picked. Write all`);
  if (!isType(schema, 'object')) fail(`${at.replace(/\.$/, '')} has no sub-fields: ${fields.join(', ')}`);
  const wanted = groups(fields), { example, examples, discriminator, additionalProperties, [KINDS]: kinds, ...rest } = schema;
  // 그 밖의 필드의 타입을 남기면, 고르지 않은 필드까지 그 타입으로 읽다가 실패한다.
  // 필드를 고른 객체는 discriminator가 고르는 종류로 나누지 않는다. 종류마다 있는 필드는 고를 수 없다.
  return { ...rest, required: schema.required?.filter((n) => wanted.has(n)),
    properties: Object.fromEntries([...wanted].map(([n, more]) => { const child = Object.hasOwn(schema.properties ?? {}, n) ? schema.properties[n] : missing(at, n, schema.properties, nested(deref)); return [n, more.length ? inner(child, more, `${at}${n}${isType(child, 'array') ? '' : '.'}`) : child]; })) };
}

/** $ref를 모두 푼 스키마에서 적은 필드만 남긴다. */
export function keep(schema, fields, at = '') {
  if (!Array.isArray(fields) || !fields.length || !schema) return schema;
  const optional = orNull(schema, (body) => keep(body, fields, at));
  if (optional) return optional;
  if (isType(schema, 'array')) return { ...schema, items: keep(schema.items, items(fields, at), `${at}[].`) };
  return pick(schema, fields, at, keep);
}

/** OpenAPI의 성공 응답에서 적은 필드만 남긴다. 줄인 타입은 API마다 따로 만들고, 전체를 쓰는 타입은 이름을 그대로 둔다. */
export function narrowOpenapi(spec, uses = {}) {
  const doc = structuredClone(spec), schemas = doc.components?.schemas ?? {};
  const at = (ref) => pointed(doc, ref);
  for (const op of Object.values(doc.paths).flatMap((methods) => Object.values(methods)).filter((o) => Array.isArray(uses[o.operationId]))) {
    const prefix = pascal(op.operationId);
    const make = (schema, fields, name, where) => {
      if (!fields.length) return schema;
      if (schema.$ref) return make(at(schema.$ref), fields, name ?? `${prefix}${schema.$ref.split('/').pop()}`, where);
      const optional = orNull(schema, (body) => make(body, fields, name, where));
      if (optional) return optional;
      if (isType(schema, 'array')) return { ...schema, items: make(schema.items, items(fields, where), undefined, `${where}[].`) };
      const next = pick(schema, fields, where, (child, more, at) => make(child, more, undefined, at), at);
      if (!name) return next;
      // 같은 스키마에서 자리마다 다른 필드를 고르면(예: 보내는 사람의 이름, 받는 사람의 주소) 타입을 따로 만들고 번호를 붙인다.
      const base = name, same = JSON.stringify(next);
      for (let n = 2; schemas[name] && JSON.stringify(schemas[name]) !== same; n++) name = `${base}${n}`;
      schemas[name] = next;
      // 스키마에 이름을 붙이지 않은 스펙에는 components나 schemas가 없다.
      (doc.components ??= {}).schemas = schemas;
      return { $ref: `#/components/schemas/${name}` };
    };
    // Keep shared Response Objects intact when another operation selects different fields.
    const bodies = successes(op.responses).flatMap(([status, r]) => {
      const response = r.$ref ? at(r.$ref) : r;
      if (!Object.keys(response.content ?? {}).some(isJson)) return [];
      const projected = structuredClone(response);
      if (r.$ref && r.description !== undefined) projected.description = r.description;
      op.responses[status] = projected;
      return Object.entries(projected.content).filter(([type]) => isJson(type)).map(([, media]) => media);
    });
    if (!bodies.length) fail(`The response of ${op.operationId} has no body. Write all instead of fields`);
    for (const media of bodies) {
      media.schema = naming(op.operationId, () => make(media.schema, uses[op.operationId], `${prefix}Result`, ''));
      delete media.example; delete media.examples;
    }
  }
  return doc;
}

/** Protobuf 본문에서 적지 않은 필드를 지운다. 번호는 그대로이므로 같은 메시지를 읽을 수 있다. */
function narrowProto(text, fields) {
  const root = new protobuf.Root(), { package: name } = protobuf.parse(text, root, { keepCase: true });
  const top = root.lookup(name).nestedArray.find((n) => n instanceof protobuf.Type), kept = new Map(), complete = new Set();
  // 같은 메시지를 두 필드가 쓰면 양쪽에서 쓰는 필드를 모두 남긴다.
  const walk = (type, paths, at) => {
    // Memoize complete traversals only. Explicit paths still need validation.
    if (!paths.length) {
      if (complete.has(type.fullName)) return;
      complete.add(type.fullName);
    }
    const wanted = paths.length ? groups(paths) : new Map(type.fieldsArray.map((f) => [f.name, []])), names = kept.get(type.fullName) ?? new Set();
    kept.set(type.fullName, names);
    for (const [n, more] of wanted) {
      const field = Object.hasOwn(type.fields, n) ? type.fields[n] : missing(at, n, type.fields, nestedProto(type));
      names.add(n);
      const child = protobuf.types.basic[field.type] === undefined && !field.type.startsWith('google.') ? type.lookup(field.type) : null;
      const rest = field.repeated && more.length ? items(more, `${at}${n}`) : more;
      if (child instanceof protobuf.Type) walk(child, rest, `${at}${n}.`);
      else if (rest.length) fail(`${at}${n} has no sub-fields: ${rest.join(', ')}`);
    }
  };
  walk(top, fields, '');
  const dropped = [], scope = [{ owner: root.lookup(name) }];
  for (const { start, end, code, open } of statements(text)) {
    const { owner, omitFrom } = scope.at(-1);
    if (code === '}') {
      if (omitFrom !== undefined) dropped.push([omitFrom, end]);
      scope.pop();
      continue;
    }
    if (open) {
      const [, kind, id] = /^(message|oneof)\s+(\w+)/.exec(code) ?? [];
      if (kind === 'oneof') {
        // protoc rejects empty groups. Drop the whole block instead of its individual fields.
        const selected = kept.get(owner.fullName);
        scope.push(owner.oneofs[id].oneof.some((member) => selected?.has(member)) ? { owner } : { omitFrom: start });
      } else scope.push({ owner: kind === 'message' ? owner.get(id) : null });
      continue;
    }
    const field = owner instanceof protobuf.Type && /^(?:(?:repeated|optional|required)\s+)?(?:map\s*<[^>]*>|[\w.]+)\s+(\w+)\s*=\s*\d/.exec(code);
    if (field && !kept.get(owner.fullName)?.has(field[1])) dropped.push([start, end]);
  }
  return dropped.reduceRight((left, [start, end]) => left.slice(0, start) + left.slice(end), text);
}

/** 문장마다 위치와 주석을 뺀 코드. 앞에 적은 주석과 같은 줄 뒤에 적은 주석은 그 문장에 넣는다. 옵션의 []와 문자열 안의 기호는 문장을 나누지 않는다. */
function statements(text) {
  const found = [], token = /\/\/[^\n]*|\/\*[\s\S]*?\*\/|"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|[[\]{};]|[^[\]{};"'/]+|\//g, rest = /[ \t]*(?:\/\/[^\n]*\n?)?/y;
  let start = 0, code = '', inside = 0;
  for (const { 0: part, index } of text.matchAll(token)) {
    if (/^\/[/*]/.test(part)) continue;
    if (part === '[') inside++; else if (part === ']') inside--;
    if (inside || !/^[{};]$/.test(part)) { code += part; continue; }
    rest.lastIndex = index + 1;
    const end = part === ';' ? index + 1 + rest.exec(text)[0].length : index + 1;
    found.push({ start, end, code: part === '}' ? '}' : code.trim(), open: part === '{' });
    start = end; code = '';
  }
  return found;
}

export const narrowEvent = (contract, fields) => (!Array.isArray(fields) ? contract.content
  : contract.type === 'PROTOBUF' ? narrowProto(contract.content, fields) : JSON.stringify(keep(JSON.parse(contract.content), fields)));

/** 맨 위에 있는 필드와 그 스키마. allOf로 나누어 적은 것도 모은다. */
export const topFields = (schema) => Object.assign({}, ...(schema.allOf ?? []).map(topFields), schema.properties);
/** 스키마에 있는 가장 안쪽 필드를 모두 적는다. */
export function leaves(combined, at = '') {
  let body;
  if (orNull(combined, (s) => (body = s))) return leaves(body, at);
  const schema = flatten(combined, unresolved, at);
  if (isType(schema, 'array')) return leaves(schema.items, `${at}[]`);
  if (!isType(schema, 'object') || !Object.keys(schema.properties ?? {}).length) return at ? [at] : [];
  return Object.entries(schema.properties).flatMap(([n, s]) => leaves(s, at ? `${at}.${n}` : n));
}
/** path가 parent이거나 그 아래의 필드인가 */
export const under = (path, parent) => path === parent || path.startsWith(`${parent}.`) || path.startsWith(`${parent}[]`);
/** except에 적은 필드와 그 아래 필드를 뺀 나머지를 목록으로 푼다. */
export function remaining(schema, except) {
  const all = leaves(schema);
  for (const e of except) if (!all.some((path) => under(path, e))) fail(`This field is not in the spec: ${e}.${fieldHint(e, all)} Available fields: ${all.join(', ')}`);
  return all.filter((path) => !except.some((e) => under(path, e)));
}
