// 생성기가 잘못 읽는 모양의 스키마를, 뜻이 같고 언어마다 맞게 읽는 모양으로 바꾼다. 스펙 파일은 바꾸지 않는다.
import { target } from './openapi.js';
import { isNull, listOf, objectFields, rewrite, unions } from './unions.js';

export const nullable = (schema) => schema?.nullable === true || [schema?.type].flat().includes('null') || Boolean(schema?.[listOf(schema)]?.some(isNull));

/** 문자열로 적은 decimal은 문자열로 읽는다. 생성기는 숫자 타입을 만들어 Go는 읽지 못하고, Kotlin과 Java는 "10.50"을 10.5로 보낸다. */
const textDecimal = (schema) => { const { format, ...rest } = schema; return ['decimal', 'number'].includes(format) && [schema.type].flat().includes('string') ? rest : schema; };
/** 타입 없이 값만 적은 enum과 const의 타입 */
const typeOf = (values) => (values.every((v) => typeof v === 'string') ? 'string' : values.every(Number.isInteger) ? 'integer' : undefined);
/** enum의 값 목록을 뺀 스키마. 안쪽까지 뺀다. */
const bare = ({ enum: values, const: only, ...one }) => {
  const type = one.type ?? typeOf((values ?? (only === undefined ? [undefined] : [only])).filter((v) => v !== null));
  return { ...one, ...(type && { type }), ...Object.fromEntries(['allOf', 'anyOf', 'oneOf'].filter((key) => one[key]).map((key) => [key, one[key].map(bare)])),
    ...(one.items && { items: bare(one.items) }), ...(typeof one.additionalProperties === 'object' && { additionalProperties: bare(one.additionalProperties) }) };
};
/**
 * map의 값이나 배열의 배열에 바로 적은 enum은 enum이 아닌 값으로 읽는다. Kotlin과 Rust의 생성 코드는 이 enum을 바깥 전체의 타입으로 쓰고,
 * Java의 생성 코드는 이름을 모두 InnerEnum으로 지어 한 객체에 두 번 나오면 컴파일되지 않는다.
 */
const plainValues = (schema) => {
  if (typeof schema.additionalProperties === 'object') return { ...schema, additionalProperties: bare(schema.additionalProperties) };
  // null을 허용하는 안쪽 배열은 anyOf로 감싸 적기도 한다.
  return [schema.items, ...(schema.items?.[listOf(schema.items)] ?? [])].some((one) => one?.items) ? { ...schema, items: bare(schema.items) } : schema;
};
/** Rust의 생성 코드는 배열과 map 안의 null을 읽지 못한다. Go의 생성 코드는 그 자리의 객체가 null이면 필수 필드가 없다고 한다. 아무 값이나 받는 타입으로 읽는다. */
const looseItems = (schema) => (['items', 'additionalProperties'].some((key) => nullable(schema[key])) ? { ...schema, ...Object.fromEntries(['items', 'additionalProperties'].filter((key) => nullable(schema[key])).map((key) => [key, {}])) } : schema);
/** 감싸 적은 것을 벗긴 스키마들 */
const inner = (one, doc) => [one, ...(one?.allOf ?? []), ...(one?.[listOf(one)] ?? [])].map((part) => target(part, doc));
/** 이름 있는 배열이나 map을 가리키는 값. Go의 생성 코드는 null을 허용하면 없는 타입의 이름(*Array)을 쓴다. */
const listRef = (one, doc) => [one, ...(one?.allOf ?? []), ...(one?.[listOf(one)] ?? [])].some((part) => part?.$ref && (target(part, doc)?.items || target(part, doc)?.additionalProperties));
const looseObjects = (schema, doc) => ['items', 'additionalProperties'].reduce((one, key) => (nullable(one[key]) && (inner(one[key], doc).some((part) => part?.properties) || listRef(one[key], doc)) ? { ...one, [key]: {} } : one), schema);
/** Kotlin과 Java의 생성 코드는 배열과 map 안에 allOf: [$ref]나 anyOf: [$ref, null]처럼 하나만 감싸 적은 값을 빈 객체로 읽는다. 목록은 null도 받으므로 감싼 것만 벗긴다. */
const directItems = (schema) => {
  const only = (one) => { const list = one && !one.properties && !one.$ref ? (one.allOf ?? one[listOf(one)])?.filter((part) => !isNull(part)) : undefined; return list?.length === 1 ? list[0] : one; };
  return ['items', 'additionalProperties'].reduce((one, key) => (only(one[key]) === one[key] ? one : { ...one, [key]: only(one[key]) }), schema);
};
/** Kotlin에서 정한 필드와 그 밖의 필드를 함께 받는 객체는 map을 상속해, 다시 보낼 때 정한 필드가 빠진다. 정한 필드만 읽는다. */
const closed = (schema) => { const { additionalProperties, ...rest } = schema; return additionalProperties && schema.properties && Object.keys(schema.properties).length ? rest : schema; };

/**
 * OpenAPI의 required는 readOnly 필드에는 응답에서만, writeOnly 필드에는 요청에서만 적용된다. 생성기는 구별하지 않아,
 * 서버가 정하는 id를 요청에 넣어야 하고 비밀번호가 없는 응답은 읽지 못한다. 그쪽에서 쓰는 스키마에서는 필수를 뺀다.
 */
function oneSided(source) {
  const doc = structuredClone(source), dropped = new Map();
  const visit = (flag, seen) => function walk(node) {
    if (node === null || typeof node !== 'object' || seen.has(node)) return;
    seen.add(node);
    if (typeof node.$ref === 'string') return walk(target(node, doc));
    const parts = [node, ...(Array.isArray(node.allOf) ? node.allOf.map((part) => target(part, doc)) : [])];
    if (node.properties || node.allOf) {
      const names = Object.entries({ ...objectFields(doc, node)?.properties, ...node.properties }).filter(([, value]) => value?.[flag] === true || target(value, doc)?.[flag] === true).map(([name]) => name);
      if (names.length) for (const part of parts) if (Array.isArray(part?.required)) dropped.set(part, [...(dropped.get(part) ?? []), ...names]);
    }
    Object.values(node).forEach(walk);
  };
  const request = visit('readOnly', new Set()), response = visit('writeOnly', new Set());
  for (const op of Object.values(doc.paths ?? {}).flatMap((item) => Object.values(item ?? {}))) {
    for (const { schema } of Object.values(target(op?.requestBody, doc)?.content ?? {})) request(schema);
    for (const one of Object.values(op?.responses ?? {})) for (const { schema } of Object.values(target(one, doc)?.content ?? {})) response(schema);
  }
  for (const [part, names] of dropped) {
    const left = part.required.filter((name) => !names.includes(name));
    if (left.length) part.required = left; else delete part.required;
  }
  return dropped.size ? doc : source;
}

/**
 * 생성기는 필드에 바로 적은 enum의 타입 이름을 필드 이름으로 짓는다. 그 이름을 쓸 수 없으면 따로 이름을 붙인 스키마로 옮긴다.
 * Rust에서는 표준 타입을 가리는 이름과 생성기가 글자로 읽는 정수 enum의 배열, Kotlin과 Java에서는 숫자로 시작하는 이름이다.
 * Kotlin에서는 대문자로만 적어 필드와 타입의 이름이 같아지는 것도 옮긴다.
 * 생성기는 타입 이름에서 한글을 지워 부모와 같은 이름을 만들므로, 한글 필드에 바로 적은 enum과 객체는 모든 언어에서 옮긴다.
 */
const SHADOWS = ['Option', 'Box', 'Vec', 'String', 'Some', 'None', 'Ok', 'Err', 'Self', 'Default', 'Clone', 'Copy', 'Debug', 'Eq', 'PartialEq', 'Ord', 'PartialOrd', 'Hash', 'Serialize', 'Deserialize'];
const UNNAMED = { rust: (type, one, inList) => SHADOWS.some((s) => s.toLowerCase() === type.toLowerCase()) || (inList && [one.type].flat().includes('integer')), kotlin: (type, one, inList, name) => /^\d/.test(type) || (/[A-Z]/.test(name) && name === name.toUpperCase()), java: (type) => /^\d/.test(type) };
function namedTypes(source, unnamed) {
  const doc = structuredClone(source), schemas = ((doc.components ??= {}).schemas ??= {}), taken = Object.keys(schemas).map((name) => name.toLowerCase());
  let moved = 0;
  const visit = (node, owner = 'Item') => {
    if (!node || typeof node !== 'object') return;
    for (const name of Object.keys((!Array.isArray(node) && node.properties) || {})) {
      const type = name.split(/[^A-Za-z0-9]+/).filter(Boolean).map((word) => `${word[0].toUpperCase()}${word.slice(1)}`).join(''), korean = /[^\p{ASCII}]/u.test(name);
      const named = (one) => one?.enum || (korean && (one?.properties || one?.allOf?.length > 1 || one?.oneOf || one?.anyOf));
      // 3.1에서는 null을 허용하는 값을 anyOf: [값, null]로 적는다. 그 안의 값을 옮긴다.
      const inside = (holder, key) => { const list = holder?.[key]?.[listOf(holder[key])], at = list?.findIndex((one) => !isNull(one)); return list?.length === 2 && list.some(isNull) ? [list, at] : [holder, key]; };
      const [from, at] = inside(node.properties, name), [holder, key, inList] = [[from, at, false], [...inside(from?.[at]?.items && from[at], 'items'), true]].find(([box, slot]) => named(box?.[slot])) ?? [];
      if (!holder || !(korean || unnamed?.(type, holder[key], inList, name))) continue;
      // 이벤트의 타입은 이벤트 이름으로 시작해야 한다. 다른 이벤트를 더해도 이름이 바뀌지 않는다.
      const base = `${/^[A-Z]/.test(type) && Object.keys(source.paths ?? {}).length ? type : `${owner}${type}`}Value`;
      let free = base;
      for (let n = 2; taken.includes(free.toLowerCase()); n++) free = `${base}${n}`;
      taken.push(free.toLowerCase());
      const { nullable: empty, description, default: preset, ...values } = holder[key];
      schemas[free] = values; moved++; visit(values, free);
      holder[key] = empty ? { allOf: [{ $ref: `#/components/schemas/${free}` }], nullable: true } : { $ref: `#/components/schemas/${free}` };
    }
    for (const one of Object.values(node)) visit(one, owner);
  };
  visit(source.paths && doc.paths);
  for (const [name, one] of Object.entries(schemas)) visit({ [name]: one }, /^[A-Z]\w*$/.test(name) ? name : undefined);
  return moved ? doc : source;
}

/** Kotlin, Java, Rust의 생성 코드는 여러 타입을 한 번에 적은 필드(3.1의 type: [string, integer])를 빈 객체로 읽는다. 아무 값이나 받는 타입으로 읽는다. */
const anyType = (schema) => (Array.isArray(schema.type) && schema.type.filter((t) => t !== 'null').length > 1 ? { ...(schema.description && { description: schema.description }) } : schema);
const FIXES = { kotlin: [anyType, plainValues, directItems, closed], java: [anyType, plainValues, directItems], rust: [anyType, plainValues, looseItems], go: [looseObjects] };
export function forLanguage(doc, language) {
  const fixes = [textDecimal, ...(FIXES[language] ?? [])];
  return unions(rewrite(language ? namedTypes(oneSided(doc), UNNAMED[language]) : oneSided(doc), (schema) => fixes.reduce((one, fix) => fix(one, doc), schema)), language);
}
