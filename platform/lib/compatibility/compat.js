// 배포된 제공자와 사용자 한 쌍이 서로 읽을 수 있는지 본다.
// Apicurio의 규칙은 한 계약의 버전끼리 비교하고, 여기서는 실제로 쓰는 API와 이벤트만 비교한다.
import protobuf from 'protobufjs';
import { isDeepStrictEqual as equal } from 'node:util';
import { exclusiveEvidence, requestEvidence } from './exclusive.js';
import { parsed as parse } from '../yamldoc.js';
import { keep, under } from '../contracts/fields.js';
import { queryProblems, schemaTypeChanges } from '../contracts/graphql.js';
import { unknownApi } from '../fail.js';
import { branches, withoutCondition } from '../contracts/unions.js';
import { anyType, ignoredHeaderParameter, isJson, jsonMedia, KINDS, pointed, successAt, successes, target } from '../contracts/openapi.js';

const problem = (path, message, level = 'block') => ({ path: path || 'body', message, level });

/** 정수 형식마다 담을 수 있는 범위. 읽는 쪽이 더 좁으면 값이 잘린다. */
const RANGE = { int32: [-(2 ** 31), 2 ** 31 - 1], uint32: [0, 2 ** 32 - 1], int64: [-(2 ** 63), 2 ** 63 - 1], uint64: [0, 2 ** 64 - 1] };
/** 언어마다 다른 타입으로 읽는 문자열 형식. date를 날짜 타입으로 만든 코드는 date-time을 읽지 못한다. */
const PARSED = ['date', 'date-time', 'time', 'duration', 'uuid', 'uri', 'byte', 'binary'];
/** $ref의 이름과, 자기 자신을 참조한 자리를 펼치는 함수. 심볼이라 문서로 내보낼 때는 나오지 않는다. */
const NAME = Symbol('name'), EXPAND = Symbol('expand');
/** 읽는 쪽이 필수로 기대해서 생긴 문제라는 표시 */
const REQUIRED = Symbol('required');
/** 요청을 보내는 쪽이 직접 확인해야 하는 문제라는 표시 */
const CONFIRM = Symbol('confirm');
const confirm = (path, message) => ({ ...problem(path, message, 'warn'), [CONFIRM]: true });
/** 형식만 달라 알려만 주는 항목. 여러 종류 가운데 하나를 고를 때는 문제로 세지 않는다. */
const FORMAT = Symbol('format'), EXCLUSIVITY = Symbol('oneOf exclusivity'), REF_REVIEW = Symbol('reference review'), REF_COMPOSED = Symbol('reference composition');
const range = (path, message) => ({ ...confirm(path, message), [FORMAT]: true });
/** 자기 자신을 참조한 자리에 두는 표시. type과 title만 보인다. */
const recursive = (title, parent) => ({ type: 'object', title, [EXPAND]: () => parent.value });

/** 값의 범위를 정하는 키워드. 앞은 가장 작은 값, 뒤는 가장 큰 값이다. */
const LIMITS = { length: ['minLength', 'maxLength'], 'item count': ['minItems', 'maxItems'], 'property count': ['minProperties', 'maxProperties'], value: ['minimum', 'maximum'] };
/** 범위와 정규식 조건을 한 모양으로 맞춘다. 경계를 뺀 범위는 3.0에서는 exclusiveMaximum: true, 3.1에서는 숫자로 적는다. */
function conditions(schema) {
  const limits = {};
  for (const [name, [least, most]] of Object.entries(LIMITS)) {
    const bound = (key, exclusiveKey, sign) => {
      const exclusive = name === 'value' ? schema[exclusiveKey] : undefined, found = [];
      const add = (value, open) => found.push({ value, open });
      if (typeof schema[key] === 'number') add(schema[key], exclusive === true);
      if (typeof exclusive === 'number') add(exclusive, true);
      return found.reduce((a, b) => narrower(a, b, sign), undefined);
    };
    limits[name] = [bound(least, 'exclusiveMinimum', -1), bound(most, 'exclusiveMaximum', 1)];
  }
  return { limits, patterns: schema.pattern === undefined ? [] : [schema.pattern], steps: schema.multipleOf === undefined ? [] : [schema.multipleOf] };
}
/** 두 경계 가운데 더 좁은 쪽. sign이 1이면 가장 큰 값, -1이면 가장 작은 값의 경계다. */
const narrower = (a, b, sign) => (!a ? b : !b ? a : (a.value - b.value) * sign < 0 || (a.value === b.value && a.open) ? a : b);

/** 종류마다 함께 적용할, 이미 normal을 거친 스키마 */
const SHARED = Symbol('shared');
/** allOf의 한쪽에는 공통 필드를, 다른 쪽에는 oneOf를 적은 스키마. 공통 필드를 종류마다 합쳐야 함께 비교한다. */
function spread(schema) {
  const { variants: kinds, ...shared } = schema;
  if (!kinds || !(shared.types?.length || shared.required?.length || Object.keys(shared.properties ?? {}).length || shared.never)) return schema;
  return { variants: kinds.map((one) => ({ one, [SHARED]: shared, [NAME]: one[NAME], title: one.title, type: one.type })), nullable: schema.nullable, properties: {}, required: [], ...conditions({}) };
}
/** 두 타입을 모두 만족하는 타입. 정수는 수이기도 하다. */
const meet = (a, b) => [...new Set([...a.filter((t) => b.includes(t) || (t === 'integer' && b.includes('number'))), ...b.filter((t) => t === 'integer' && a.includes('number'))])];
/** 타입 없이 적은 enum과 const의 타입. OpenAPI 3.1에서는 값만 적기도 한다. */
const typesOf = (values = []) => [...new Set(values.map((v) => (v === null ? 'null' : Number.isInteger(v) ? 'integer' : Array.isArray(v) ? 'array' : typeof v)))];
/** null을 허용하는지는 oneOf 전체에서 한 번만 비교한다. 그래서 종류끼리 비교할 때는 null을 뺀다. */
const VALUE = Symbol('value');
const hasNull = (s) => s.nullable === true || [s.type].flat().includes('null') || Boolean(s.enum?.includes(null)) || (s.oneOf ?? s.anyOf ?? []).some(hasNull);
const withoutNull = (s) => (hasNull(s) ? { [VALUE]: s, [NAME]: s[NAME], title: s.title, type: [s.type].flat().filter((t) => t && t !== 'null') } : s);
/** 여러 타입을 한 번에 적은 스키마는 타입마다 하나의 종류로 본다. */
const kindsOf = (s) => (s.variants ?? (s.types.length > 1 ? s.types.map((type) => ({ ...s, type, types: [type] })) : [s])).map(withoutNull);
/** 자기 자신을 참조한 자리를 펼치고, allOf를 합치고, null 허용과 여러 타입을 한 모양으로 맞춘다. */
function normal(schema) {
  if (schema[VALUE]) return { ...normal(schema[VALUE]), nullable: false };
  if (schema[SHARED]) return spread(both(schema[SHARED], normal(schema.one)));
  if (schema[EXPAND]) { const { [EXPAND]: expand, type, title, ...beside } = schema; return { ...normal(expand()), ...beside }; }
  if (schema.allOf) {
    const { allOf, ...own } = schema;
    return spread([own, ...allOf].map(normal).reduce(both));
  }
  const variants = schema.oneOf ?? schema.anyOf;
  if (variants) {
    const { oneOf, anyOf, ...own } = schema, some = variants.filter((v) => v.type !== 'null'), nullable = schema.nullable || variants.some(hasNull);
    if (some.length === 1) return { ...both(normal(own), normal(some[0])), ...(nullable && { nullable: true }) };
    // 종류마다 공통으로 적은 필드가 있으면 각 종류에 합친다.
    const shared = own.type || own.properties || own.required;
    return { ...own, variants: shared ? some.map((v) => ({ allOf: [own, v], [NAME]: v[NAME] })) : some, nullable, ...conditions(own) };
  }
  const values = schema.enum ?? (schema.const === undefined ? undefined : [schema.const]);
  const all = [schema.type ?? (schema.properties ? 'object' : schema.items ? 'array' : typesOf(values))].flat(), types = all.filter((t) => t !== 'null');
  return { ...schema, ...conditions(schema), types, enum: values?.filter((v) => v !== null), nullable: Boolean(schema.nullable) || types.length < all.length || Boolean(values?.includes(null)) };
}
const PARTS = Symbol('parts'), order = new WeakMap(), merged = new WeakMap();
let count = 0;
/**
 * 같은 필드를 여러 번 적은 allOf의 필드. 같은 조각이면 같은 객체를 돌려준다.
 * 자기 자신을 참조하는 필드에 매번 새 객체를 만들면, 이미 비교한 짝인지 알 수 없어 비교가 끝나지 않는다.
 */
function together(a, b) {
  const parts = [...new Set([a, b].flatMap((x) => x[PARTS] ?? [x[EXPAND]?.() ?? x]))];
  if (parts.length === 1) return parts[0];
  for (const x of parts) if (!order.has(x)) order.set(x, count++);
  let at = merged;
  for (const x of parts.toSorted((x, y) => order.get(x) - order.get(y))) { if (!at.has(x)) at.set(x, new WeakMap()); at = at.get(x); }
  if (!at.has(at)) at.set(at, { allOf: parts, [PARTS]: parts });
  return at.get(at);
}
/** oneOf를 여러 번 적은 allOf는 종류의 조합마다 하나의 종류가 된다. */
const combined = (a, b) => a.flatMap((x) => b.map((y) => {
  const one = together(x, y);
  return x[NAME] && y[NAME] ? { ...one, [NAME]: `${x[NAME]} and ${y[NAME]}` } : one;
}));
/** allOf의 다른 조각에 적은 additionalProperties. 서버만 검사하므로 요청에서만 본다. 같은 조각이면 같은 객체여야 비교가 끝난다. */
const CLOSED = Symbol('closed'), REFUSED = { [CLOSED]: false }, limited = new WeakMap();
const limitedTo = (rest) => { if (!rest) return REFUSED; if (!limited.has(rest)) limited.set(rest, { [CLOSED]: rest }); return limited.get(rest); };
/** allOf는 양쪽을 모두 만족해야 한다. */
function both(a, b) {
  const types = !a.types?.length ? b.types : !b.types?.length ? a.types : meet(a.types, b.types);
  const properties = { ...a.properties };
  // allOf의 한 조각에 적은 additionalProperties는 다른 조각에만 적은 필드에도 적용된다.
  for (const [one, other] of [[a, b], [b, a]]) for (const [name, schema] of Object.entries(other.properties ?? {})) {
    if (!one.properties?.[name] && one.additionalProperties !== undefined && one.additionalProperties !== true) properties[name] = together(schema, limitedTo(one.additionalProperties));
  }
  for (const [name, schema] of Object.entries(b.properties ?? {})) properties[name] = a.properties?.[name] ? together(a.properties[name], schema) : properties[name] ?? schema;
  const typed = [a, b].filter((x) => x.types?.length || x.variants);
  const closed = [a, b].some((x) => x.additionalProperties === false), narrow = (name, i) => narrower(a.limits[name][i], b.limits[name][i], i ? 1 : -1);
  // 배열의 항목과 map의 값도 양쪽을 모두 만족해야 한다.
  const inner = Object.fromEntries(['items', 'additionalProperties'].filter((key) => [a, b].every((x) => x[key] && typeof x[key] === 'object')).map((key) => [key, together(a[key], b[key])]));
  return { ...a, ...b, ...inner, ...(closed && { additionalProperties: false }), uniqueItems: Boolean(a.uniqueItems || b.uniqueItems),
    limits: Object.fromEntries(Object.keys(LIMITS).map((name) => [name, [narrow(name, 0), narrow(name, 1)]])), patterns: [...new Set([...a.patterns, ...b.patterns])], steps: [...a.steps, ...b.steps],
    // 양쪽을 모두 만족하는 타입이 없으면 어떤 값도 읽지 못한다.
    ...((a.never || b.never || (a.types?.length && b.types?.length && !types.length)) && { never: true }),
    types, properties, required: [...new Set([...(a.required ?? []), ...(b.required ?? [])])], enum: a.enum && b.enum ? a.enum.filter((v) => b.enum.includes(v)) : a.enum ?? b.enum, variants: a.variants && b.variants ? combined(a.variants, b.variants) : a.variants ?? b.variants,
    // OpenAPI 3.0에서는 allOf로 감싼 $ref 옆에 nullable만 적어 null을 허용한다고 표시한다.
    nullable: (typed.length > 0 && typed.every((x) => x.nullable)) || [a, b].some((x) => !typed.includes(x) && x.nullable) };
}

// Compare bounds on the integer lattice only after types and allOf constraints
// have been resolved. The writer's domain determines which values matter.
function discreteBound(bound, sign) {
  if (!bound) return bound;
  const { value, open } = bound;
  const endpoint = sign < 0
    ? (open ? Math.floor(value) + 1 : Math.ceil(value))
    : (open ? Math.ceil(value) - 1 : Math.floor(value));
  return Number.isSafeInteger(endpoint) ? { value: endpoint, open: false } : bound;
}

/** reader가 writer보다 엄격한 조건. writer가 보낼 수 있는 값을 reader가 거절한다. */
function stricter(w, r, path) {
  const found = [], text = (b) => `${b.value}${b.open ? ' exclusive' : ''}`;
  // 보낼 값이 정해져 있으면 그 값이 조건에 맞는지만 본다.
  const rejected = (allowed) => (w.enum ? w.enum.some((v) => !allowed(v)) : true);
  const measure = { length: (v) => (typeof v === 'string' ? [...v].length : undefined), value: (v) => (typeof v === 'number' ? v : undefined) };
  const whole = w.types.length === 1 && w.types[0] === 'integer';
  for (const name of Object.keys(LIMITS)) for (const [i, label, sign] of [[0, 'minimum', -1], [1, 'maximum', 1]]) {
    const normalize = (bound) => whole && name === 'value' ? discreteBound(bound, sign) : bound;
    const now = normalize(r.limits[name][i]), own = normalize(w.limits[name][i]) ?? (i === 0 && name !== 'value' ? { value: 0, open: false } : undefined);
    if (!now || (own && narrower(own, now, sign) === own) || (own && own.value === now.value && own.open === now.open)) continue;
    const inside = (v) => { const size = measure[name]?.(v); return size === undefined || (size - now.value) * sign < 0 || (size === now.value && !now.open); };
    if (rejected(inside)) found.push(problem(path, w.limits[name][i] ? `${label} ${name} became stricter: was ${text(own)}, now ${text(now)}` : `new ${label} ${name}: ${text(now)}`));
  }
  for (const step of r.steps) if (rejected((v) => typeof v !== 'number' || v % step === 0) && !w.steps.some((s) => s % step === 0)) found.push(problem(path, `only multiples of ${step} are accepted`));
  if (r.uniqueItems && !w.uniqueItems) found.push(problem(path, 'duplicate items are no longer accepted'));
  const patterns = r.patterns.filter((p) => !w.patterns.includes(p));
  const matches = (p) => (v) => { try { return typeof v !== 'string' || new RegExp(p, 'u').test(v); } catch { return false; } };
  // 정규식끼리는 어느 쪽이 넓은지 계산하지 않는다.
  for (const p of patterns) if (rejected(matches(p))) found.push(w.patterns.length ? confirm(path, `the value pattern changed: was ${w.patterns.join(', ')}, now ${p}. Check that the values you send match the new pattern`) : problem(path, `new value pattern: ${p}`));
  if (r.types.includes('string') && r.format && r.format !== w.format && !PARSED.includes(r.format)) found.push(confirm(path, `a string format is now set: ${r.format}. Check that the values you send match it`));
  return found;
}

/** 자리마다 타입을 적은 배열(prefixItems)의 같은 자리에 있는 두 스키마. 한쪽만 자리를 적었으면 다른 쪽은 items로 본다. */
const prefixLength = (a, b) => Math.max(a.prefixItems?.length ?? 0, b.prefixItems?.length ?? 0);
const places = (a, b, limit = Infinity) => Array.from({ length: Math.min(prefixLength(a, b), limit) }, (_, i) => [a.prefixItems?.[i] ?? a.items, b.prefixItems?.[i] ?? b.items, i]);

// Only a strict request's proven writer length can make a tuple position unreachable.
// Beyond both prefixes, the two tail schemas apply to the same positions.
function arrayReads(w, r, path, next, strict) {
  const upper = w.limits['item count'][1]?.value;
  const limit = strict && prefixLength(w, r) > 0 && Number.isSafeInteger(upper) && upper >= 0 ? upper : Infinity;
  const tail = limit > prefixLength(w, r) ? canRead(w.items, r.items, `${path}[]`, next, strict) : [];
  return [...tail, ...places(w, r, limit).flatMap(([a, b, i]) => canRead(a, b, `${path}[${i}]`, next, strict))];
}

// A permutation of identical, simple tuple assertions preserves their
// conjunction. Align only that proven order-only edit before the structural
// comparison; do not infer equivalence for changed or unsupported schemas.
function alignTupleOrder(writer, reader) {
  if (writer.type !== 'array' || reader.type !== 'array' ||
      !Number.isSafeInteger(writer.maxItems) || writer.maxItems < 0 ||
      !Array.isArray(writer.allOf) || !Array.isArray(reader.allOf) ||
      writer.allOf.length !== reader.allOf.length || writer.allOf.length < 2 ||
      equal(writer.allOf, reader.allOf)) return reader;
  const plain = (schema, keys) => schema && typeof schema === 'object' &&
    !Array.isArray(schema) && Reflect.ownKeys(schema).every((key) => keys.includes(key));
  const scalar = (schema) => plain(schema, ['type', 'enum']) &&
    ['integer', 'number', 'string', 'boolean'].includes(schema.type) &&
    (schema.enum === undefined || (Array.isArray(schema.enum) && schema.enum.every((v) =>
      v === null || ['string', 'number', 'boolean'].includes(typeof v))));
  const part = (schema) => plain(schema, ['prefixItems']) &&
    Array.isArray(schema.prefixItems) && schema.prefixItems.every(scalar);
  const { allOf: old, ...own } = writer, { allOf: next, ...other } = reader;
  if (!plain(own, ['type', 'maxItems', 'minItems']) || !equal(own, other) ||
      !old.every(part) || !next.every(part)) return reader;
  const remaining = [...next], aligned = [];
  for (const branch of old) {
    const index = remaining.findIndex((candidate) => equal(branch, candidate));
    if (index < 0) return reader;
    aligned.push(remaining.splice(index, 1)[0]);
  }
  return { ...reader, allOf: aligned };
}

/**
 * writer가 만든 데이터를 reader가 읽을 때 생기는 문제를 돌려준다.
 * strict는 요청을 비교할 때 켠다. 서버는 길이나 정규식 같은 조건도 검사하지만, 응답과 이벤트를 읽는 생성 코드는 타입만 확인한다.
 */
export function canRead(writer, reader, path = '', seen = [], strict = false) {
  if (!writer || !reader || typeof writer !== 'object' || typeof reader !== 'object') return [];
  if (strict) reader = alignTupleOrder(writer, reader);
  // 자기 자신을 참조하는 타입은 같은 짝을 다시 만나면 멈춘다.
  const pair = [writer, reader].map((x) => x[EXPAND]?.() ?? x);
  if (seen.some(([w, r]) => w === pair[0] && r === pair[1])) return [];
  // 생성 코드는 필수 필드만 다르게 적은 oneOf를 객체 하나로 읽는다. 서버는 요청에서 그 조건을 검사한다.
  const next = [...seen, pair], [w, r] = [writer, reader].map((x, i) => { const one = strict ? pair[i] : withoutCondition(pair[i]); return normal(one === pair[i] ? x : one); }), found = [];
  if (w['x-number'] !== r['x-number']) return [problem(path, `field number ${w['x-number']} is read as ${r['x-number']}`)];
  if (r.never && !w.never) return [problem(path, 'the types written in allOf contradict each other, so no value can be read')];
  if (strict && r[CLOSED] === false && w[CLOSED] !== false) return [problem(path, 'rejected because another part of allOf accepts only its own fields')];
  if (strict && r[CLOSED] && w[CLOSED] === undefined) found.push(...canRead(writer, r[CLOSED], path, next, strict));
  if (w.nullable && !r.nullable) found.push(problem(path, 'the value can be null but the reader does not accept null'));
  found.push(...kindsRead(w[KINDS], r[KINDS], path, next, strict));
  if (strict) {
    const review = [...new Set([writer, reader, w, r].flatMap((schema) => schema[REF_REVIEW] ?? []))];
    if (review.length) found.push({ ...confirm(path, `adjacent reference constraints require manual review: ${review.join(', ')}`), [FORMAT]: true });
    const evidence = exclusiveEvidence(pair[0], pair[1]);
    if (evidence?.exact) return found;
    if (evidence && Object.hasOwn(evidence, 'witness')) return [...found, problem(path, 'the new request alternatives reject a value accepted by the previous schema')];
    if (w.variants || r.variants) {
      const comparisons = [...found, ...variants(w, r, path, next, strict)];
      return evidence?.unresolved && !comparisons.length
        ? [{ ...confirm(path, 'oneOf exclusivity could not be established. Check that every previously accepted request matches exactly one branch'), [EXCLUSIVITY]: true }]
        : comparisons;
    }
  }
  if (w.variants || r.variants) return [...found, ...variants(w, r, path, next, strict)];
  const unreadable = w.types.filter((t) => !r.types.includes(t) && !(t === 'integer' && r.types.includes('number')));
  if (r.types.length && (unreadable.length || !w.types.length)) return [...found, problem(path, `${w.types.length ? `type ${w.types.join(', ')}` : 'an unspecified type'} is read as ${r.types.join(', ')}`)];
  if (w['x-wire'] !== r['x-wire']) return [...found, problem(path, 'the same number is read with a different Protobuf wire type, so the value changes')];
  const [from, to] = [RANGE[w.format], RANGE[r.format]];
  if (from && to && (from[0] < to[0] || from[1] > to[1])) found.push(problem(path, w.format === 'int64' && r.format === 'int32' ? 'a 64-bit integer is read as 32-bit' : `a ${w.format} integer is read as ${r.format}`));
  if (w.types.includes('integer') && r.types.includes('integer')) {
    if (!w.format && r.format === 'int32') found.push(range(path, 'an integer without a format is read as int32. Check that the values fit in int32'));
    if (w.format === 'int64' && !r.format) found.push(range(path, 'an int64 integer is read as an integer without a format. Check that the values fit the range of the reader'));
  }
  if (strict && w.format === 'double' && r.format === 'float') found.push(range(path, 'a double value is received as float. Check that the lower precision is acceptable'));
  if (r.types.includes('string') && w.format !== r.format && PARSED.includes(r.format)) found.push(problem(path, `a string ${w.format ? `of format ${w.format}` : 'without a format'} is read as ${r.format}`));
  if (w['x-bytes'] && r.types.includes('string') && !r['x-bytes']) found.push(problem(path, 'bytes are read as text'));
  if (w['x-numbers'] && !r['x-numbers'] && r.types.includes('string')) found.push(problem(path, 'the number of an enum value is read as text'));
  if (r['x-numbers'] && w['x-numbers']) found.push(...numbersRead(w['x-numbers'], r['x-numbers'], path));
  else if (r.enum) {
    const unknown = (w.enum ?? []).filter((v) => !r.enum.includes(v));
    if (unknown.length) found.push(problem(path, `unknown value: ${unknown.join(', ')}`));
    // 요청을 비교할 때 읽는 쪽은 제공자의 새 스펙이므로, 목록이 생겨 값이 제한된 것이다.
    if (!w.enum) found.push(problem(path, strict ? `now accepts only: ${r.enum.join(', ')}` : 'the list of allowed values was removed'));
  }
  if (strict) found.push(...stricter(w, r, path));
  if (r.types.includes('array')) found.push(...arrayReads(w, r, path, next, strict));
  if (r.types.includes('object')) found.push(...fieldsRead(w, r, path, next, strict));
  return found;
}

/** Protobuf의 enum은 이름이 아니라 번호로 보낸다. 모르는 번호는 받을 수 있지만, 아는 값의 번호가 바뀌면 다른 값으로 읽는다. */
function numbersRead(writer, reader, path) {
  const found = [], unknown = [], named = (values, number) => Object.keys(values).filter((name) => values[name] === number);
  for (const [name, number] of Object.entries(writer)) {
    const read = named(reader, number);
    if (read.includes(name)) continue;
    if (Object.hasOwn(reader, name)) found.push(problem(path, `${name} is sent as ${number}, which is read as ${read[0] ?? 'an unknown value'}`));
    else if (!read.length) unknown.push(name);
    else if (!read.some((old) => Object.hasOwn(writer, old))) found.push(confirm(path, `the value ${number} was renamed from ${read[0]} to ${name}. Check that it means the same`));
    // 새 이름이 옛 값의 번호를 쓰고 옛 값은 다른 번호로 옮겼으면 옛 값에서 이미 알린다. 별칭은 문제가 아니다.
  }
  if (unknown.length) found.push(problem(path, `unknown value: ${unknown.join(', ')}`, 'warn'));
  return found;
}

/** discriminator의 값으로 고르는 종류. 모르는 값이 오면 생성 코드는 응답 전체를 읽지 못한다. oneOf에 새로 더한 종류는 variants에서 알린다. */
function kindsRead(w, r, path, seen, strict) {
  if (!w || !r) return [];
  const at = path ? `${path}.${r.property}` : r.property, names = [...r.values.values()].map((k) => k.name);
  if (w.property !== r.property) return [problem(at, `the type is now chosen by another field: ${w.property}`)];
  return [...w.values].flatMap(([value, { name, schema }]) => {
    const known = r.values.get(value);
    if (!known) return schema || names.includes(name) ? [problem(at, `unknown value: ${value}`)] : [];
    return canRead(schema, known.schema, path, seen, strict);
  });
}

/** oneOf와 anyOf. writer의 모든 종류를 reader의 어느 하나로 읽을 수 있어야 한다. */
function variants(w, r, path, seen, strict) {
  const writers = kindsOf(w), readers = r.variants ? kindsOf(r) : [withoutNull(r)], last = (ref) => ref.split('/').pop();
  const found = writers.flatMap((one, i) => {
    // discriminator가 있으면 읽는 쪽은 모양이 아니라 그 값으로 종류를 고른다. 모양이 같은 종류가 있어도 모르는 값이면 읽지 못한다.
    const values = w[KINDS] && r[KINDS] && one[NAME] ? [...w[KINDS].values].filter(([, k]) => last(k.name) === one[NAME]).map(([value]) => value) : [];
    if (values.length) {
      const known = values.map((value) => r[KINDS].values.get(value)).find(Boolean), chosen = known && readers.find((x) => x[NAME] === last(known.name));
      if (chosen) return canRead(one, chosen, path, seen, strict);
      if (!known && !readers.some((x) => x[NAME] === one[NAME])) return [problem(path, `unknown variant: ${one[NAME]}`)];
    }
    if (readers.length === 1) return canRead(one, readers[0], path, seen, strict);
    const same = one[NAME] && readers.find((x) => x[NAME] === one[NAME]);
    if (same) return canRead(one, same, path, seen, strict);
    const answers = readers.map((x) => ({ x, problems: canRead(one, x, path, seen, strict) }));
    // 타입이 맞는 종류가 있으면 그 종류로 읽는다. 범위처럼 직접 확인할 것이 있으면 그것만 알린다.
    const fits = answers.map(({ problems }) => problems).filter((problems) => problems.every((p) => p[FORMAT] || p[EXCLUSIVITY])).toSorted((x, y) => x.length - y.length)[0];
    if (fits) return fits;
    // 이름이 없는 종류의 선택 필드만 바뀐 경우. 필수 필드를 모두 아는 종류가 있으면 그 종류로 읽고 주의만 준다.
    const known = one.required?.length ? one.required : Object.keys(one.properties ?? {});
    const changed = known.length && answers.find(({ x, problems }) => known.every((name) => x.properties?.[name]) && problems.every((p) => p.level !== 'block'));
    if (changed) return changed.problems;
    // 같은 종류의 필드가 바뀐 것이면 종류를 모른다고 하지 않고 그 필드를 알린다.
    const kin = answers.filter(({ x, problems }) => sameKind(one, x) && problems.some((p) => p.level === 'block')).toSorted((x, y) => x.problems.length - y.problems.length)[0];
    if (kin) return kin.problems;
    return [problem(path, `unknown variant: ${one[NAME] ?? one.title ?? ([one.type].flat().join(', ') || `number ${i + 1}`)}`)];
  });
  return [...new Map(found.map((p) => [`${p.path}\n${p.message}`, p])).values()];
}
/** 값이 하나로 정해진 필드(예: type: CARD)가 모두 같으면 같은 종류다. 그런 필드가 없으면 필드의 이름이 모두 같아야 한다. */
function sameKind(a, b) {
  const [one, other] = [a, b].map((x) => normal(x).properties ?? {}), only = (field) => { const { enum: values } = field ? normal(field) : {}; return values?.length === 1 ? values[0] : undefined; };
  const names = Object.keys(one), fixed = names.filter((name) => only(one[name]) !== undefined && only(other[name]) !== undefined);
  if (fixed.length) return fixed.every((name) => only(one[name]) === only(other[name]));
  return names.length > 0 && names.length === Object.keys(other).length && names.every((name) => Object.hasOwn(other, name));
}

/** readOnly 필드는 요청에, writeOnly 필드는 응답에 쓰지 않는다. */
const hidden = (schema, strict) => [schema, ...(schema?.allOf ?? [])].some((s) => s?.[strict ? 'readOnly' : 'writeOnly'] === true);

// A oneof belongs to one message. Only the grouping matters, not its name.
const PROTO_ONEOFS = Symbol('Protobuf oneofs');
function oneofProblems(writer, reader, path) {
  if (!reader[PROTO_ONEOFS]) return [];
  // Each independent tag is a separate choice. Members of one writer group cannot coexist.
  const choices = new Map(Object.values(writer.properties ?? {}).map(field => [field['x-number'], field['x-number']]));
  for (const [group, members] of writer[PROTO_ONEOFS] ?? []) {
    for (const [, number] of members) if (choices.has(number)) choices.set(number, group);
  }
  const found = [];
  for (const [group, members] of reader[PROTO_ONEOFS]) {
    const shared = members.filter(([name, number]) => Object.hasOwn(reader.properties, name) && choices.has(number));
    if (new Set(shared.map(([, number]) => choices.get(number))).size < 2) continue;
    for (const [name] of shared) {
      found.push(problem(path ? `${path}.${name}` : name, `the writer can send multiple members of oneof ${group}, but the reader keeps only the last one`));
    }
  }
  return found;
}

function fieldsRead(w, r, path, seen, strict) {
  const found = oneofProblems(w, r, path);
  const written = Object.fromEntries(Object.entries(w.properties ?? {}).filter(([, schema]) => !hidden(schema, strict)));
  for (const [name, schema] of Object.entries(r.properties ?? {})) {
    const at = path ? `${path}.${name}` : name;
    if (hidden(schema, strict)) {
      if (strict && written[name]) found.push(confirm(at, 'this field became readOnly, so the value you send is ignored'));
      continue;
    }
    const required = r.required?.includes(name);
    if (!written[name]) {
      // Protobuf는 없는 필드를 오류 없이 기본값으로 읽는다. 그래서 더 위험하다.
      if (schema['x-number']) found.push(problem(at, 'the field is missing, so it is read as the default value'));
      else found.push({ ...problem(at, required ? 'a required field is missing' : 'an optional field is missing', required ? 'block' : 'warn'), ...(required && { [REQUIRED]: true }) });
      continue;
    }
    if (required && !w.required?.includes(name)) found.push({ ...problem(at, 'a required field became optional'), [REQUIRED]: true });
    found.push(...canRead(written[name], schema, at, seen, strict));
  }
  if (strict) for (const name of Object.keys(written).filter((n) => !r.properties?.[n] && typeof r.additionalProperties !== 'object')) {
    const at = path ? `${path}.${name}` : name;
    found.push(r.additionalProperties === false ? problem(at, 'rejected because only the listed fields are accepted now') : confirm(at, 'this field is no longer accepted. Check whether you may still send it'));
  }
  // 읽는 쪽이 정하지 않은 필드의 타입까지 적었으면, 모르는 필드의 값도 그 타입으로 읽는다.
  if (typeof r.additionalProperties === 'object') for (const name of Object.keys(written).filter((n) => !r.properties?.[n])) found.push(...canRead(written[name], r.additionalProperties, path ? `${path}.${name}` : name, seen, strict));
  // 키가 정해지지 않은 객체(map)는 값의 타입을 견준다.
  const values = [w, r].map((x) => (typeof x.additionalProperties === 'object' ? x.additionalProperties : undefined)), at = `${path}{}`;
  if (values[1] && values[0]) found.push(...(w['x-key'] === r['x-key'] ? canRead(...values, at, seen, strict) : [problem(at, `a ${w['x-key']} key is read as ${r['x-key']}`)]));
  else if (strict && values[0] && r.additionalProperties === false) found.push(problem(at, 'rejected because only the listed fields are accepted now'));
  else if (values[1] && Object.keys(values[1]).length && !(strict && Object.keys(written).length)) found.push(problem(at, 'the value type is not specified', w.additionalProperties === false ? 'warn' : 'block'));
  return found;
}

/** 새 스키마에서 필수가 된 필드. 토픽에 남은 이전 메시지에는 이 필드가 없을 수 있다. */
export const newlyRequired = (before, after) => canRead(eventSchema(before), eventSchema(after)).filter((p) => p[REQUIRED]).map((p) => p.path);

// OpenAPI 3.1 Schema Objects apply local assertions in addition to the reference.
// Only compose assertions the ordinary request comparator can represent. Keep
// annotations at the use site and report the unsupported assertions separately.
const refAnnotations = new Set(['title', 'description', 'default', 'example', 'examples', 'deprecated', 'readOnly', 'writeOnly', '$comment']);
const refBounds = { integer: ['minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum'], number: ['minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum'], string: ['minLength', 'maxLength'], array: ['minItems', 'maxItems', 'uniqueItems'], object: ['minProperties', 'maxProperties', 'properties', 'required'] };
function requestRef(schema, root) {
  const { $ref, ...siblings } = schema, annotations = {}, assertions = {}, unknown = [];
  // A direct, single-type reference permits these independent assertions. A
  // local overlay is a separate node so it does not leak to recursive uses.
  const base = pointed(root, $ref), allowed = typeof base?.type === 'string' && !base.$ref && Object.hasOwn(refBounds, base.type) ? refBounds[base.type] : [];
  for (const [key, value] of Object.entries(siblings)) {
    if (refAnnotations.has(key) || key.startsWith('x-')) annotations[key] = value;
    else if (allowed.includes(key) && !base.oneOf && !base.anyOf && !base.allOf && !base.discriminator &&
      (!['exclusiveMinimum', 'exclusiveMaximum'].includes(key) || typeof value === 'number') &&
      (key !== 'required' || (Array.isArray(value) && value.every((name) => Object.hasOwn(base.properties ?? {}, name) || Object.hasOwn(siblings.properties ?? {}, name))))) assertions[key] = value;
    else unknown.push(key);
  }
  if (!Object.keys(assertions).length && !unknown.length) return undefined;
  return { ...annotations, allOf: [{ $ref }, assertions], [REF_COMPOSED]: true, ...(unknown.length && { [REF_REVIEW]: unknown }) };
}
const is31 = doc => /^3\.1(?:\.|$)/.test(doc.openapi ?? '');
const requestSchema = (schema, doc) => resolve(schema, doc, [], { left: MAX_REFS }, is31(doc));

const MAX_REFS = 50_000;

// These assertions are not covered by the structural inclusion comparator.
// Compare their declarations independently before canRead can return early.
const unsupportedRequest = ['not', 'if', 'then', 'else', 'patternProperties', 'propertyNames', 'dependentRequired', 'dependentSchemas', 'contains', 'minContains', 'maxContains', 'unevaluatedProperties', 'unevaluatedItems'];
const schemaMaps = ['properties', 'patternProperties', 'dependentSchemas', '$defs', 'definitions'];
const schemaLists = ['allOf', 'oneOf', 'anyOf', 'prefixItems'];
const schemaValues = ['items', 'additionalProperties', 'not', 'if', 'then', 'else', 'propertyNames', 'contains', 'unevaluatedProperties', 'unevaluatedItems'];
// Strip annotations only at schema positions, not in literal values or field names.
function assertionShape(value, doc, parents = [], budget = { left: MAX_REFS }) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
  if (--budget.left < 0) throw Object.assign(new Error('Request assertion expands to too many schemas for review'), { expected: true });
  const child = (x) => assertionShape(x, doc, parents, budget);
  const shape = Object.fromEntries(Object.entries(value).filter(([key]) => !refAnnotations.has(key)).map(([key, x]) => [key,
    schemaMaps.includes(key) && x && typeof x === 'object' ? Object.fromEntries(Object.entries(x).map(([n, v]) => [n, child(v)])) :
      schemaLists.includes(key) && Array.isArray(x) ? x.map(child) : schemaValues.includes(key) ? child(x) : x]));
  // An unchanged reference can have a changed target. Preserve local target
  // declarations without following cycles or accessing remote schemas.
  if (typeof value.$ref === 'string' && !parents.includes(value.$ref)) {
    const target = pointed(doc, value.$ref);
    if (target !== undefined) return [shape, assertionShape(target, doc, [...parents, value.$ref], budget)];
  }
  return shape;
}
// Keep typed path segments as identity; render a readable path only for a finding.
// Literal property names can contain dots, brackets, or traversal-like text.
const simplePathName = (name) => /^[\p{L}_$][\p{L}\p{N}_$-]*$/u.test(name);
function requestAssertionPath(root, segments) {
  return root + segments.map(([kind, value]) => {
    if (kind === 'property') return simplePathName(value) && !['allOf', 'oneOf', 'anyOf', 'variant'].includes(value) ? `.${value}` : `[${JSON.stringify(value)}]`;
    if (kind === 'items') return '[]';
    if (kind === 'additionalProperties') return '{}';
    if (kind === 'prefixItems') return `[${value}]`;
    if (kind === 'variant') return `.variant[${simplePathName(value) ? value : JSON.stringify(value)}]`;
    return `.${kind}[${value}]`;
  }).join('');
}
function requestAssertions(schema, doc, path = [], found = new Map()) {
  if (!schema || typeof schema !== 'object' || schema[EXPAND] || schema.readOnly === true) return found;
  const identity = JSON.stringify(path), assertions = found.get(identity) ?? new Map();
  for (const key of unsupportedRequest) if (Object.hasOwn(schema, key)) {
    const x = schema[key];
    const shape = schemaMaps.includes(key) ? Object.fromEntries(Object.entries(x ?? {}).map(([n, v]) => [n, assertionShape(v, doc)])) :
      schemaValues.includes(key) ? assertionShape(x, doc) : x;
    const values = assertions.get(key) ?? [];
    if (!values.some((v) => equal(v, shape))) assertions.set(key, [...values, shape]);
  }
  if (assertions.size) found.set(identity, assertions);
  // The resolved reference graph has explicit recursive edge markers. The
  // target was already visited, and adjacent assertions have their own warning.
  for (const [name, child] of Object.entries(schema.properties ?? {})) requestAssertions(child, doc, [...path, ['property', name]], found);
  requestAssertions(schema.items, doc, [...path, ['items']], found);
  requestAssertions(schema.additionalProperties, doc, [...path, ['additionalProperties']], found);
  for (const [i, child] of (schema.prefixItems ?? []).entries()) requestAssertions(child, doc, [...path, ['prefixItems', i]], found);
  for (const key of ['allOf', 'oneOf', 'anyOf']) for (const [i, child] of (schema[key] ?? []).entries()) requestAssertions(child, doc, schema[REF_COMPOSED] && key === 'allOf' ? path : [...path, [key, i]], found);
  if (!schema.oneOf && !schema.anyOf) for (const [value, { schema: child }] of schema[KINDS]?.values ?? []) requestAssertions(child, doc, [...path, ['variant', value]], found);
  return found;
}
// A Boolean at a request boundary is a schema, not an absent object.
// Follow aliases with annotations only. Keep assertion siblings on the requestRef path.
function booleanRequest(schema, doc) {
  if (!is31(doc)) return;
  if (typeof schema === 'boolean') return schema;
  if (!schema?.$ref) return;
  const seen = new Set();
  while (schema?.$ref && !seen.has(schema.$ref)) {
    if (Object.keys(schema).some(k => k !== '$ref' && !refAnnotations.has(k) && !k.startsWith('x-'))) return;
    seen.add(schema.$ref);
    schema = pointed(doc, schema.$ref);
  }
  if (typeof schema === 'boolean') return schema;
}

function compareBoolean(writer, reader, path) {
  if (writer === false || reader === true) return [];
  if (reader === false && writer === true) return [problem(path, 'the new request schema rejects every value')];
  // Ignore the component label, but retain recursive markers and assertions.
  const { [NAME]: oldName, ...old } = writer;
  const { [NAME]: newName, ...next } = reader;
  if (writer === true && Object.keys(next).every(k => refAnnotations.has(k) || k.startsWith('x-'))) return [];
  const siblings = old[REF_REVIEW] ?? next[REF_REVIEW];
  if (siblings) return [confirm(path, `adjacent reference constraints require manual review: ${siblings.join(', ')}`)];
  const evidence = requestEvidence(old, reader === false ? { allOf: [false] } : next);
  if (evidence.exact) return [];
  if (Object.hasOwn(evidence, 'witness')) return [problem(path, 'the new request schema rejects a previously accepted value')];
  return [confirm(path, 'Boolean request schema changed. Check compatibility manually')];
}

function compareRequest(was, is, built, now, path, fallback) {
  const writer = requestSchema(was ?? fallback, built), reader = requestSchema(is, now);
  const before = requestAssertions(writer, built), after = requestAssertions(reader, now);
  const review = [...new Set([...before.keys(), ...after.keys()])].flatMap((at) => {
    const old = before.get(at), next = after.get(at);
    const changed = unsupportedRequest.filter((key) => !equal(old?.get(key), next?.get(key)) || Boolean(old?.has(key)) !== Boolean(next?.has(key)));
    return changed.length ? [confirm(requestAssertionPath(path, JSON.parse(at)), `unsupported request assertions changed: ${changed.join(', ')}. Check compatibility manually`)] : [];
  });
  const old = booleanRequest(was, built), next = booleanRequest(is, now);
  if (was != null && is != null && (old !== undefined || next !== undefined)) {
    const changes = compareBoolean(old ?? writer, next ?? reader, path);
    return [...changes, ...review];
  }
  return [...canRead(writer, reader, path, [], true), ...review];
}



/** $ref를 풀어 JSON Schema 한 덩어리로 만든다. 자기 자신을 참조하는 자리는 이름만 남기고, 비교할 때 펼친다. */
export function resolve(schema, root, parents = [], budget = { left: MAX_REFS }, request31 = false) {
  if (!schema || typeof schema !== 'object') return schema;
  if (schema.$ref) {
    if (request31) {
      const adjacent = requestRef(schema, root);
      if (adjacent) return resolve(adjacent, root, parents, budget, true);
    }
    // 갈래마다 다시 참조하는 스키마는 펼친 크기가 단계 수의 지수로 커진다.
    if ((budget.left -= 1) < 0) throw Object.assign(new Error(`The schema ${schema.$ref} expands to more than ${MAX_REFS} references. Reduce the references that repeat at each level`), { expected: true });
    const parent = parents.find((p) => p.ref === schema.$ref), name = schema.$ref.split('/').pop();
    if (parent) return recursive(name, parent);
    const here = { ref: schema.$ref }, { $ref, ...beside } = schema;
    // 3.1에서는 $ref 옆에 설명이나 null 허용을 함께 적을 수 있다.
    const found = request31 ? pointed(root, schema.$ref) : target(schema, root), kinds = found?.discriminator && !found.oneOf && !found.anyOf ? branches(root, found, schema.$ref).filter(([, to]) => to !== schema.$ref) : [];
    // 부모만 가리키는 자리에는 자식도 온다. 자식마다 부모에 없는 부분을 함께 비교한다.
    const own = (to) => { const child = pointed(root, to); return resolve({ ...child, ...(child.allOf && { allOf: child.allOf.filter((part) => part.$ref !== schema.$ref) }) }, root, [...parents, here], budget, request31); };
    return here.value = { ...resolve(found, root, [...parents, here], budget, request31), ...beside, [NAME]: name, ...(kinds.length && { [KINDS]: { property: found.discriminator.propertyName, values: new Map(kinds.map(([value, to]) => [value, { name: to, schema: own(to) }])) } }) };
  }
  const inside = (x) => resolve(x, root, parents, budget, request31), next = { ...schema };
  if (schema.items) next.items = inside(schema.items);
  if (schema.prefixItems) next.prefixItems = schema.prefixItems.map(inside);
  if (schema.properties) next.properties = Object.fromEntries(Object.entries(schema.properties).map(([k, v]) => [k, inside(v)]));
  if (typeof schema.additionalProperties === 'object') next.additionalProperties = inside(schema.additionalProperties);
  for (const key of ['allOf', 'oneOf', 'anyOf']) if (schema[key]) next[key] = schema[key].map(inside);
  if (schema.allOf?.length > 1) next.allOf = next.allOf.map(({ [KINDS]: kinds, ...part }) => part);
  if (schema.discriminator && (schema.oneOf ?? schema.anyOf)) next[KINDS] = { property: schema.discriminator.propertyName, values: new Map(branches(root, schema).map(([value, to]) => [value, { name: to }])) };
  return next;
}

/** 이름과 전송 방식. 전송 방식이 다르면 같은 번호라도 읽지 못한다. */
const integer = (format, wire) => ({ type: 'integer', format, 'x-wire': wire });
const PROTO_TYPES = {
  string: { type: 'string' }, bool: { type: 'boolean' }, bytes: { type: 'string', format: 'byte', 'x-bytes': true }, double: { type: 'number', 'x-wire': 'double' }, float: { type: 'number', format: 'float', 'x-wire': 'float' },
  int32: { type: 'integer', format: 'int32' }, int64: { type: 'integer', format: 'int64' }, uint32: { type: 'integer', format: 'uint32' }, uint64: { type: 'integer', format: 'uint64' },
  sint32: integer('int32', 'zigzag'), sint64: integer('int64', 'zigzag'), fixed32: integer('uint32', 'fixed32'), sfixed32: integer('int32', 'fixed32'), fixed64: integer('uint64', 'fixed64'), sfixed64: integer('int64', 'fixed64'),
};
/** 이벤트의 본문. 한 파일에 메시지가 여럿이면 처음 것이다. */
export const mainMessage = (root, name) => root.lookup(name).nestedArray.find((n) => n instanceof protobuf.Type);
export function protoSchema(text) {
  const root = new protobuf.Root();
  const { package: name } = protobuf.parse(text, root, { keepCase: true, alternateCommentMode: true });
  const shape = (type, parents) => {
    const parent = parents.find((p) => p.type === type);
    if (parent) return recursive(type.name, parent);
    const here = { type }, one = (field) => {
      const basic = PROTO_TYPES[field.type];
      if (basic) return basic;
      if (field.type === 'google.protobuf.Timestamp') return { type: 'string', format: 'date-time' };
      const node = type.lookup(field.type);
      if (!node) throw Object.assign(new Error(`Unreadable Protobuf type: ${field.type} of ${type.name}.${field.name}`), { expected: true });
      return node instanceof protobuf.Enum ? { type: 'string', enum: Object.keys(node.values), 'x-numbers': node.values } : shape(node, [...parents, here]);
    };
    const groups = type.oneofsArray.filter(group => group.fieldsArray.length > 1)
      .map(group => [group.name, group.fieldsArray.map(field => [field.name, field.id])]);
    return here.value = { type: 'object', title: type.name, required: [],
      ...(groups.length && { [PROTO_ONEOFS]: groups }),
      properties: Object.fromEntries(type.fieldsArray.map((f) => {
        const privacy = /@privacy (\w+)/.exec(f.comment ?? '')?.[1], value = one(f);
        return [f.name, { ...(f.map ? { type: 'object', additionalProperties: value, 'x-key': f.keyType } : f.repeated ? { type: 'array', items: value } : value), 'x-number': f.id, ...(privacy && { 'x-privacy': privacy }) }];
      })) };
  };
  return shape(mainMessage(root, name), []);
}

export const eventSchema = (contract) => (contract.type === 'PROTOBUF' ? protoSchema(contract.content) : jsonSchema(contract.content));
const jsonSchema = (text) => { const schema = JSON.parse(text); return resolve(schema, schema); };

function findOperation(doc, id) {
  for (const [path, methods] of Object.entries(doc.paths)) {
    for (const [method, op] of Object.entries(methods)) if (op?.operationId === id) return { path, method, op: whole(doc, methods, op) };
  }
  return null;
}
/** path에 적은 공통 파라미터와 components에 둔 요청, 응답, 파라미터까지 채운 API */
function whole(doc, shared, op) {
  const parameters = new Map([...(shared.parameters ?? []), ...(op.parameters ?? [])]
    .map((p) => target(p, doc))
    .filter((p) => !ignoredHeaderParameter(p))
    .map((p) => [`${p.in}:${p.name}`, p]));
  return { ...op, parameters: [...parameters.values()], requestBody: target(op.requestBody, doc), responses: Object.fromEntries(Object.entries(op.responses ?? {}).map(([status, r]) => [status, target(r, doc)])) };
}
const jsonBody = (content) => jsonMedia(content)?.[1].schema;

/** API 하나의 성공 응답. 본문이 없으면 undefined다. */
export function responseSchema(contract, id) {
  const doc = parse(contract.content), found = findOperation(doc, id);
  if (!found) unknownApi(contract.artifactId, id, Object.values(doc.paths).flatMap((item) => Object.values(item)).map((o) => o?.operationId).filter(Boolean));
  const body = successes(found.op.responses).map(([, r]) => jsonBody(r.content)).find(Boolean);
  return body && resolve(body, doc);
}

/** API 하나의 파라미터, 요청 본문, 성공 응답을 참조를 푼 스키마로 돌려준다. 파라미터와 필수 여부에 같은 키를 쓴다. */
export function operationSchemas(contract, id, parameterKey = (p) => p.name) {
  const doc = parse(contract.content), { op } = findOperation(doc, id), body = jsonBody(op.requestBody?.content);
  const params = op.parameters.map((p) => [parameterKey(p), p]);
  const parameter = {
    properties: Object.fromEntries(params.map(([key, p]) => [key, {
      ...resolve(parameterSchema(p), doc), ...(p.description && { description: p.description }),
    }])),
    required: params.filter(([, p]) => p.required).map(([key]) => key),
  };
  return { parameter, request: body && resolve(body, doc), response: responseSchema(contract, id) };
}

/** 보내는 쪽이 쓰는 content type. 생성 코드는 JSON이 있으면 JSON을 쓴다. */
const mediaOf = (content) => jsonMedia(content) ?? Object.entries(content ?? {})[0];
const bare = (type) => type.split(';')[0].trim().toLowerCase();
/** 스펙에는 application/*처럼 범위로도 적을 수 있다. */
/** OpenAPI에서 한 미디어 타입에 여러 항목이 맞으면 선언 순서와 무관하게 가장 구체적인 항목을 쓴다. */
function findMedia(content, type) {
  const exact = bare(type), entries = Object.entries(content ?? {});
  const match = (range) => entries.find(([t]) => bare(t) === range);
  return match(exact) ?? match(exact.split('/')[0] + '/*') ?? match('*/*');
}
const listed = (content) => Object.keys(content ?? {}).join(', ') || 'none';

function requestProblems(id, p, c, now, built) {
  const body = p.op.requestBody, sent = c.op.requestBody, path = `${id} request`, found = [];
  if (!body?.content) return sent?.content ? [confirm(path, 'a request body is no longer accepted. Check whether you may still send it')] : [];
  if (!sent?.content) return body.required ? [problem(path, 'a required request body is not sent')] : [];
  if (body.required && !sent.required) found.push(problem(path, 'the request body became required'));
  const media = mediaOf(sent.content);
  if (!media) return [...found, problem(path, 'the consumer request body declares no media type')];
  const [type, mine] = media, wanted = findMedia(body.content, type) ?? (anyType(type) ? jsonMedia(body.content) : undefined);
  if (!wanted) return [...found, problem(path, `the ${type} body is not accepted. Accepted: ${listed(body.content)}`)];
  return [...found, ...compareRequest(mine.schema, wanted[1].schema, built, now, path, { type: 'object' })];
}

function responseProblems(id, status, response, known, now, built, fields) {
  const path = `${id} response`, found = [];
  const headers = (r, doc) => new Map(Object.entries(r.headers ?? {})
    .filter(([name]) => name.toLowerCase() !== 'content-type')
    .map(([name, h]) => [name.toLowerCase(), { name, ...target(h, doc) }]));
  const written = headers(response, now);
  for (const [key, h] of headers(known, built)) {
    const header = written.get(key), at = `${path} header ${h.name}`;
    if (!header) found.push(problem(at, h.required ? 'a required header is missing' : 'an optional header is missing', h.required ? 'block' : 'warn'));
    else {
      if (h.required && !header.required) found.push(problem(at, 'a required header became optional'));
      found.push(...canRead(resolve(parameterSchema(header), now), resolve(parameterSchema(h), built), at));
    }
  }
  const read = mediaOf(known.content);
  if (!read) return found;
  // application/json을 application/hal+json으로 바꿔도 JSON으로 읽을 수 있다.
  const wrote = findMedia(response.content, read[0]) ?? (isJson(read[0]) ? jsonMedia(response.content) : undefined);
  if (!wrote) return [...found, problem(path, `the response body format changed: was ${read[0]}, now ${listed(response.content)}`)];
  // OpenAPI 3.1 allows true in place of {}. A typed reader still needs a type check.
  const schema = wrote[1].schema;
  const writer = schema === true && is31(now) ? {} : resolve(schema, now) ?? {};
  return [...found, ...canRead(writer, keep(resolve(read[1].schema, built), fields), path)];
}

/** 같은 파라미터인지 정하는 이름. 경로 변수는 이름이 주소에 나오지 않아 자리로, 헤더는 대소문자를 구별하지 않고 비교한다. */
const sentName = (x, path) => (x.in === 'path' ? placeOf(path, x.name) : x.in === 'header' ? x.name.toLowerCase() : x.name);

/** 파라미터의 스키마. content로 적은 파라미터는 그 안의 스키마다. */
export const parameterSchema = (x) => x.schema ?? mediaOf(x.content)?.[1].schema;
/** 배열과 객체는 같은 스키마라도 style과 explode에 따라 다르게 보낸다. */
function serialization(x, doc) {
  if (x.content) return mediaOf(x.content)?.[0];
  if (!normal(resolve(x.schema ?? {}, doc)).types?.some((t) => t === 'array' || t === 'object')) return 'single';
  const style = x.style ?? (['query', 'cookie'].includes(x.in) ? 'form' : 'simple');
  return `style: ${style}, explode: ${x.explode ?? style === 'form'}`;
}
// RFC 9110 §8.3.1: type and subtype ignore case, but parameter values may not.
function parameterMediaKey(media) {
  const [type] = media.split(';', 1);
  return type.replace(/[A-Z]/g, c => c.toLowerCase()) + media.slice(type.length);
}
function parameterProblems(id, p, c, now, built) {
  const keyOf = (x, { path }) => `${x.in}:${sentName(x, path)}`;
  const found = [], sent = new Map(c.op.parameters.map((x) => [keyOf(x, c), x])), taken = new Set(p.op.parameters.map((x) => keyOf(x, p)));
  for (const x of p.op.parameters) {
    const mine = sent.get(keyOf(x, p)), at = `${id} ${x.name}`;
    if (x.required && !mine?.required) found.push(problem(at, 'a required parameter is not sent'));
    if (!mine) continue;
    const [from, to] = [serialization(mine, built), serialization(x, now)];
    if (!from || !to) {
      found.push(problem(at, 'the parameter content declares no media type'));
      continue;
    }
    const changed = mine.content && x.content ? parameterMediaKey(from) !== parameterMediaKey(to) : from !== to;
    if (changed && from !== 'single' && to !== 'single') found.push(problem(at, `the way values are written changed: was ${from}, now ${to}`));
    found.push(...compareRequest(parameterSchema(mine), parameterSchema(x), built, now, at));
  }
  for (const [key, x] of sent) if (!taken.has(key)) found.push(confirm(`${id} ${x.name}`, 'this parameter is no longer accepted. Check whether you may still send it'));
  return found;
}

/** 성공 응답에서 아직 만들지 않았다고 표시한 필드. 경로 -> 요청한 서비스. 경로는 ojak.yaml의 fields처럼 items[].name으로 적는다. */
export function draftFields(doc, op) {
  const found = new Map();
  const walk = (s, path, depth) => {
    if (!s || typeof s !== 'object' || depth > 12) return;
    if (path && s['x-draft'] !== undefined) found.set(path, [...new Set([...(found.get(path) ?? []), ...[s['x-draft']].flat()])]);
    for (const [name, child] of Object.entries(s.properties ?? {})) walk(child, path ? `${path}.${name}` : name, depth + 1);
    walk(s.items, `${path}[]`, depth + 1);
    for (const part of [...(s.allOf ?? []), ...(s.oneOf ?? []), ...(s.anyOf ?? [])]) walk(part, path, depth + 1);
  };
  for (const [, response] of successes(op?.responses)) {
    for (const media of Object.values(target(response, doc)?.content ?? {})) if (media.schema) walk(resolve(media.schema, doc), '', 0);
  }
  return found;
}

/**
 * 구현 전인 필드를 읽는 서비스만 막는다. 필드를 적은 서비스는 그 목록으로 판정한다.
 * 전체를 쓰거나 적지 않은 서비스는 요청한 쪽이면 막고, 아니면 확인만 부탁한다.
 */
function draftFieldProblems(id, p, c, now, built, caller, declared) {
  const known = draftFields(built, c.op);
  return [...draftFields(now, p.op)].flatMap(([path, asked]) => {
    const where = `${id} response ${path}`, message = 'this field is only agreed in the spec and is not implemented yet';
    if (Array.isArray(declared) && declared.length) return declared.some((f) => under(path, f) || under(f, path)) ? [{ ...problem(where, message), draft: true }] : [];
    if (asked.includes(caller)) return [{ ...problem(where, message), draft: true }];
    return known.has(path) ? [confirm(where, `${message}. Check whether you read it`)] : [];
  });
}

/** 인증 방식의 목록. 하나만 만족하면 된다. 이름이 아니라 실제 방식으로 비교한다. 인증 없이 호출할 수 있으면 빈 방식이 들어 있다. */
function securityOf(doc, op) {
  const wanted = op.security ?? doc.security ?? [];
  return (wanted.length ? wanted : [{}]).map((one) => new Map(Object.entries(one).map(([name, scopes]) => {
    const { type, in: place, name: key, scheme } = target(doc.components?.securitySchemes?.[name], doc) ?? { type: name };
    return [JSON.stringify([type, place, ...[key, scheme].map((v) => v && String(v).toLowerCase())]), { name, scopes }];
  })));
}
function securityProblems(id, p, c, now, built) {
  const accepted = securityOf(now, p.op), used = securityOf(built, c.op);
  const enough = (mine) => accepted.some((one) => [...one].every(([key, { scopes }]) => mine.has(key) && scopes.every((s) => mine.get(key).scopes.includes(s))));
  const refused = used.filter((mine) => !enough(mine)), text = (all) => all.map((one) => [...one.values()].map(({ name, scopes }) => `${name}${scopes.length ? `(${scopes.join(', ')})` : ''}`).join(' and ') || 'no authentication').join(' or ');
  if (!refused.length) return [];
  return [refused.length === used.length ? problem(id, `the authentication changed: was ${text(used)}, now ${text(accepted)}`) : confirm(id, `this authentication is no longer accepted: ${text(refused)}. Check whether you use it`)];
}

/** 요청을 받는 쪽은 모르는 선택 항목이 있어도 되므로, 깨지는 것과 직접 확인할 것만 남긴다. */
const forSender = (problems) => problems.filter((x) => x.level === 'block' || x[CONFIRM]);

function apiProblems(provider, consumer, operationIds, caller, fields = {}) {
  const now = parse(provider.content), built = parse(consumer.content);
  return operationIds.flatMap((id) => {
    const p = findOperation(now, id), c = findOperation(built, id);
    if (!c) return [problem(id, 'declared as used but not in the spec')];
    if (!p) return [problem(id, 'this version of the provider spec does not have this API')];
    if (p.op['x-draft']) return [{ ...problem(id, 'only the spec is agreed and the API is not implemented yet'), draft: true }];
    const denied = p.op['x-allowed-callers'] && !p.op['x-allowed-callers'].includes(caller);
    return [...(denied ? [problem(id, 'the caller is not approved')] : []), ...draftFieldProblems(id, p, c, now, built, caller, fields[id]), ...operationProblems(id, p, c, now, built, fields[id])];
  });
}
// Split a 2XX range only at explicit overrides in the other contract.
// Compare the remaining range once, unless every status is already covered.
function comparisonResponses(responses, other) {
  const range = responses['2XX'];
  if (!range) return successes(responses);
  const codes = new Set([...Object.keys(responses), ...Object.keys(other)].filter(code => /^2\d\d$/.test(code)));
  const pairs = [...codes].map(code => [code, responses[code] ?? range]);
  if (codes.size < 100) pairs.push(['2XX', range]);
  return pairs;
}

/** 경로 변수의 이름은 보내는 주소에 나오지 않는다. */
const shapeOf = (path) => path.replace(/\{[^}]+\}/g, '{}');
const placeOf = (path, name) => [...path.matchAll(/\{([^}]+)\}/g)].findIndex(([, one]) => one === name);
function operationProblems(id, p, c, now, built, fields) {
  if (shapeOf(p.path) !== shapeOf(c.path) || p.method !== c.method) return [problem(id, `the address changed from ${c.method.toUpperCase()} ${c.path} to ${p.method.toUpperCase()} ${p.path}`)];
  const found = [...securityProblems(id, p, c, now, built), ...forSender([...parameterProblems(id, p, c, now, built), ...requestProblems(id, p, c, now, built)])];
  const responses = comparisonResponses(p.op.responses, c.op.responses);
  if (!responses.length && successes(c.op.responses).length) found.push(problem(`${id} response`, 'the API no longer declares a success response'));
  for (const [status, response] of responses) {
    const known = successAt(c.op.responses, status);
    found.push(...(known ? responseProblems(id, status, response, known, now, built, fields) : [problem(`${id} ${status}`, 'unknown success response')]));
  }
  return found;
}

/** 같은 API의 두 버전을 비교한다. 특정 서비스가 부르는 상황이 아니므로 모든 API를 보고, 호출 권한은 바뀐 것만 알린다. */
export function apiChanges(after, before) {
  const now = parse(after.content), built = parse(before.content);
  const ids = Object.values(built.paths).flatMap((item) => Object.values(item)).map((op) => op?.operationId).filter(Boolean);
  return ids.flatMap((id) => {
    const p = findOperation(now, id), c = findOperation(built, id), callers = [c, p].map((x) => x?.op['x-allowed-callers']);
    if (!p) return [problem(id, 'the API is gone')];
    const found = operationProblems(id, p, c, now, built), removed = callers[0]?.filter((name) => callers[1] && !callers[1].includes(name)) ?? [];
    if (p.op['x-draft'] && !c.op['x-draft']) found.push(problem(id, 'an implemented API became not implemented'));
    const had = draftFields(built, c.op), implemented = [...draftFields(now, p.op).keys()].filter((path) => !had.has(path));
    if (implemented.length) found.push(problem(id, `marked as not implemented: ${implemented.join(', ')}`, 'warn'));
    if (removed.length) found.push(problem(id, `removed from the services allowed to call it: ${removed.join(', ')}`));
    if (!callers[0] && callers[1]) found.push(problem(id, `now only these services can call it: ${callers[1].join(', ')}`, 'warn'));
    return found;
  });
}

/**
 * provider는 제공자가 배포한 계약, consumer는 사용자가 코드를 만들 때 쓴 계약이다.
 * use는 REST면 { caller, operations, fields: { API: 목록 } }, 이벤트면 { fields: 목록 }, GraphQL이면 { queries: [{ file, text }] }이다.
 * fields를 적었으면 그 필드만 비교한다. all이거나 적지 않았으면 전체를 비교한다.
 */
export function pairProblems(provider, consumer, use = {}) {
  if (provider.type === 'OPENAPI') return apiProblems(provider, consumer, use.operations, use.caller, use.fields);
  if (provider.type === 'GRAPHQL') return queryProblems(provider.content, consumer.content, use.queries);
  return canRead(eventSchema(provider), keep(eventSchema(consumer), use.fields));
}

const typeName = (s) => `${s.variants ? 'multiple variants' : s.types.join(' | ') || 'unspecified'}${s.format ? `(${s.format})` : ''}${s.nullable ? ' | null' : ''}`;
/** 두 스키마의 같은 자리에서 타입이나 형식, null 허용이 다른 곳 */
function typeWalk(before, after, path, found, seen = []) {
  if (!before || !after || typeof before !== 'object' || typeof after !== 'object') return found;
  const pair = [before, after].map((x) => x[EXPAND]?.() ?? x);
  if (seen.some(([a, b]) => a === pair[0] && b === pair[1])) return found;
  const next = [...seen, pair], a = normal(before), b = normal(after);
  if (typeName(a) !== typeName(b)) found.push({ path: path || 'body', before: typeName(a), after: typeName(b) });
  for (const [i, one] of (a.variants ?? []).entries()) typeWalk(one, one[NAME] ? b.variants?.find((x) => x[NAME] === one[NAME]) : b.variants?.[i], path, found, next);
  for (const [value, { schema }] of a[KINDS]?.values ?? []) typeWalk(schema, b[KINDS]?.values.get(value)?.schema, path, found, next);
  typeWalk(a.items, b.items, `${path}[]`, found, next);
  for (const [one, other, i] of places(a, b)) typeWalk(one, other, `${path}[${i}]`, found, next);
  for (const [name, schema] of Object.entries(a.properties ?? {})) typeWalk(schema, b.properties?.[name], path ? `${path}.${name}` : name, found, next);
  typeWalk(a.additionalProperties, b.additionalProperties, `${path}{}`, found, next);
  return found;
}
function apiTypeChanges(after, before) {
  const now = parse(after.content), built = parse(before.content), found = [];
  const compare = (where, was, is) => found.push(...typeWalk(resolve(was, built), resolve(is, now), '', []).map((x) => ({ ...x, path: x.path === 'body' ? where : `${where}${x.path.startsWith('[') ? '' : '.'}${x.path}` })));
  for (const op of Object.values(built.paths).flatMap((item) => Object.values(item))) {
    const c = op?.operationId && findOperation(built, op.operationId), p = c && findOperation(now, op.operationId);
    if (!p) continue;
    for (const x of c.op.parameters) compare(`${op.operationId} parameter ${x.name}`, parameterSchema(x), parameterSchema(p.op.parameters.find((y) => y.in === x.in && sentName(y, p.path) === sentName(x, c.path)) ?? {}));
    compare(`${op.operationId} request`, jsonBody(c.op.requestBody?.content), jsonBody(p.op.requestBody?.content));
    for (const [status, response] of comparisonResponses(c.op.responses, p.op.responses)) compare(`${op.operationId} response`, jsonBody(response.content), jsonBody(successAt(p.op.responses, status)?.content));
  }
  return found;
}
/** 같은 계약의 두 버전에서 타입이 바뀐 곳. 쓰는 서비스가 있는지와 관계없이 모두 적는다. 판정에는 쓰지 않는다. */
export function typeChanges(after, before) {
  if (after.type === 'OPENAPI') return apiTypeChanges(after, before);
  if (after.type === 'GRAPHQL') return schemaTypeChanges(after.content, before.content);
  return typeWalk(eventSchema(before), eventSchema(after), '', []);
}
