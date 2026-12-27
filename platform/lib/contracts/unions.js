// 여러 모양 가운데 하나인 스키마(oneOf, anyOf, discriminator)를 언어마다 읽을 수 있는 코드가 나오는 모양으로 바꾼다.
import { pointed, refKeys } from './openapi.js';

const SCHEMAS = '#/components/schemas/';
const refTo = (name) => `${SCHEMAS}${name.replaceAll('~', '~0').replaceAll('/', '~1')}`;
const nameOf = (ref) => (ref?.startsWith(SCHEMAS) && refKeys(ref).length === 3 ? refKeys(ref)[2] : undefined);
const isMap = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
export const isNull = (s) => s?.type === 'null';
export const listOf = (schema) => ['oneOf', 'anyOf'].find((key) => Array.isArray(schema?.[key]));
const extendsRef = (schema, ref) => (schema?.allOf ?? []).some((part) => part?.$ref === ref);

/** 스키마의 필드. allOf로 나누어 적은 것도 모은다. 객체가 아니면 undefined다. */
export function objectFields(doc, schema, open = []) {
  if (schema?.$ref) return open.includes(schema.$ref) ? undefined : objectFields(doc, pointed(doc, schema.$ref), [...open, schema.$ref]);
  if (!isMap(schema) || listOf(schema) || (schema.additionalProperties && !schema.properties) || !(schema.type === 'object' || schema.properties || schema.allOf)) return undefined;
  const parts = (schema.allOf ?? []).map((part) => objectFields(doc, part, open));
  if (parts.includes(undefined)) return undefined;
  return { properties: Object.assign({}, ...parts.map((p) => p.properties), schema.properties), required: [...new Set([...parts.flatMap((p) => p.required), ...(schema.required ?? [])])] };
}

/**
 * discriminator가 고르는 [값, 스키마의 $ref] 목록. mapping에 없으면 그 스키마가 하나로 정한 값이고, 그것도 없으면 스키마의 이름이다.
 * oneOf 없이 discriminator만 있는 스키마는 allOf로 그 스키마를 잇는 스키마들이 대상이다.
 */
export function branches(doc, schema, ref) {
  const { propertyName, mapping = {} } = schema?.discriminator ?? {}, key = listOf(schema), schemas = doc.components?.schemas ?? {};
  if (!propertyName) return [];
  const written = Object.entries(mapping).map(([value, to]) => [value, to.startsWith('#') ? to : refTo(to)]).filter(([, to]) => pointed(doc, to));
  const possible = key ? schema[key].map((s) => s?.$ref).filter(nameOf) : ref ? Object.keys(schemas).map(refTo).filter((to) => extendsRef(pointed(doc, to), ref)) : [];
  const left = possible.filter((to) => !written.some(([, known]) => known === to)).map((to) => {
    const kind = objectFields(doc, { $ref: to })?.properties[propertyName], only = kind?.const ?? (kind?.enum?.length === 1 ? kind.enum[0] : undefined);
    return [typeof only === 'string' ? only : nameOf(to), to];
  });
  return [...written, ...left];
}

/** 이름을 키로 쓰는 자리. 그 안의 키는 스키마의 낱말이 아니다. */
const NAMED = ['properties', 'schemas', 'responses', 'parameters', 'requestBodies', 'headers', 'paths'], VALUES = ['example', 'examples', 'default', 'enum', 'const', 'mapping'];
/** 문서의 스키마 자리를 안쪽부터 차례로 바꾼다. */
export function rewrite(node, change, holder) {
  if (Array.isArray(node)) return node.map((one) => rewrite(one, change));
  if (!isMap(node)) return node;
  const named = NAMED.includes(holder);
  const next = Object.fromEntries(Object.entries(node).map(([key, value]) => [key, VALUES.includes(key) && !named ? value : rewrite(value, change, named ? undefined : key)]));
  return named ? next : change(next);
}
const mappingOf = (found) => Object.fromEntries(found);

/** 생성기는 mapping에 없는 스키마를 고르지 못하므로 모두 적는다. TypeScript는 mapping이 없으면 컴파일되지 않는 코드가 나온다. */
function complete(doc) {
  const named = (schema, ref) => { const found = branches(doc, schema, ref); return found.length ? { ...schema, discriminator: { ...schema.discriminator, mapping: mappingOf(found) } } : schema; };
  const next = rewrite(doc, (schema) => (schema.discriminator && listOf(schema) ? named(schema) : schema)), schemas = next.components?.schemas ?? {};
  for (const [name, schema] of Object.entries(schemas)) if (schema?.discriminator && !listOf(schema)) schemas[name] = named(schema, refTo(name));
  return next;
}
/** 다른 스키마가 allOf로 잇는, discriminator가 있는 스키마 */
const parents = (doc) => Object.entries(doc.components?.schemas ?? {}).filter(([name, s]) => s?.discriminator && !listOf(s) && Object.values(doc.components.schemas).some((child) => extendsRef(child, refTo(name)))).map(([name]) => name);
const fresh = (schemas, name) => { let found = name; for (let n = 2; Object.hasOwn(schemas, found); n++) found = `${name}${n}`; return found; };

/** Go의 생성 코드는 부모를 embed해서 자식의 필드를 읽지 못한다. 부모는 자식 가운데 하나로, 자식은 부모의 필드를 모두 가진 객체로 바꾼다. */
function withoutParents(doc) {
  const schemas = doc.components?.schemas;
  for (const name of parents(doc)) {
    const { discriminator, ...base } = schemas[name], shared = fresh(schemas, `${name}Base`), ref = refTo(name), used = Object.values(discriminator.mapping);
    schemas[shared] = base;
    for (const child of Object.values(schemas)) if (extendsRef(child, ref)) child.allOf = child.allOf.map((part) => (part.$ref === ref ? { ...part, $ref: refTo(shared) } : part));
    const mapping = Object.fromEntries(Object.entries(discriminator.mapping).map(([value, to]) => [value, to === ref ? refTo(shared) : to]));
    schemas[name] = { ...(base.description && { description: base.description }), oneOf: [...new Set(used)].map((to) => ({ $ref: to === ref ? refTo(shared) : to })), discriminator: { ...discriminator, mapping } };
  }
  return doc;
}

/** 갈래마다 다르게 정의한 필드의 타입. 형식만 다르면 타입을 남기고, 타입이 다르면 정하지 않는다. */
const either = (a, b) => (a.type && a.type === b.type && !['object', 'array'].includes(a.type) ? { type: a.type } : {});
/** 갈래의 모든 필드를 가진 객체 하나. 어느 갈래에나 있는 필드만 필수로 둔다. 객체가 아닌 갈래가 있으면 아무 값이나 받는다. */
function merged(doc, list) {
  const all = list.map((s) => objectFields(doc, s));
  if (all.includes(undefined)) return {};
  const properties = {};
  for (const [name, child] of all.flatMap((one) => Object.entries(one.properties))) properties[name] = !Object.hasOwn(properties, name) || JSON.stringify(properties[name]) === JSON.stringify(child) ? child : either(properties[name], child);
  return { type: 'object', properties, required: all[0].required.filter((name) => all.every((one) => one.required.includes(name))) };
}

/** Kotlin과 Java는 부모와 자식으로 적은 것만 하위 타입으로 읽는다. 나머지는 모든 필드를 가진 객체 하나로 만들고, 어느 쪽에나 있는 필드만 필수로 둔다. */
function withParents(doc) {
  const schemas = doc.components?.schemas ?? {}, made = new Map();
  const taken = new Map(parents(doc).flatMap((name) => Object.keys(schemas).filter((child) => extendsRef(schemas[child], refTo(name))).map((child) => [child, name])));
  const keep = ({ description, nullable, title }, list) => ({ ...(title && { title }), ...(description && { description }), ...((nullable || list.some(isNull)) && { nullable: true }) });
  const parentOf = (schema, list, own) => {
    const { propertyName, mapping } = schema.discriminator, names = list.map((s) => nameOf(s.$ref));
    if (names.includes(undefined)) return undefined;
    const children = names.map((name) => schemas[name]), first = taken.get(names[0]);
    if (first && names.every((name) => taken.get(name) === first)) {
      if (schemas[first].discriminator.propertyName !== propertyName) return undefined;
      schemas[first].discriminator.mapping = { ...mapping, ...schemas[first].discriminator.mapping };
      return first;
    }
    if (names.some((name) => taken.has(name)) || children.some((child) => !objectFields(doc, child) || !child.properties?.[propertyName])) return undefined;
    const name = own ?? fresh(schemas, names.length > 3 ? `${names[0]}Or${names.length - 1}Others` : names.join('Or'));
    const { type, description } = children[0].properties[propertyName], parent = { type: 'object', required: [propertyName], properties: { [propertyName]: { type: type ?? 'string', ...(description && { description }) } }, discriminator: { propertyName, mapping } };
    for (const child of children) {
      const { allOf = [], properties: { [propertyName]: kind, ...properties }, required = [], ...rest } = child;
      for (const key of Object.keys(child)) delete child[key];
      Object.assign(child, { ...(rest.description && { description: rest.description }), allOf: [{ $ref: refTo(name) }, ...allOf, { ...rest, type: 'object', properties, required: required.filter((n) => n !== propertyName) }] });
    }
    for (const child of names) taken.set(child, name);
    schemas[name] = parent;
    return name;
  };
  const replaced = (schema, own) => {
    const key = listOf(schema), list = schema[key]?.filter((s) => !isNull(s)) ?? [];
    if (list.length < 2) return schema;
    // 공통 필드를 함께 적었으면 이미 있는 부모에는 그 필드가 없으므로 따로 만든다.
    const kin = [...new Set(list.map((s) => taken.get(nameOf(s.$ref))))], parent = schema.discriminator ? parentOf(schema, list, own) : kin.length === 1 && !schema.properties ? kin[0] : undefined;
    if (parent) return parent === own ? schemas[own] : { ...keep(schema, schema[key]), allOf: [{ $ref: refTo(parent) }] };
    return { ...keep(schema, schema[key]), ...merged(doc, schema.properties ? [...list.map((s) => ({ allOf: [s, { type: 'object', properties: schema.properties, required: schema.required }] }))] : list) };
  };
  // 이름 있는 스키마를 먼저 바꾸어 그 이름을 부모의 이름으로 쓴다.
  for (const [name, schema] of Object.entries(schemas)) if (listOf(schema)) made.set(name, schema);
  for (const [name, schema] of made) schemas[name] = replaced(schema, name);
  const inside = (schema) => (listOf(schema) ? replaced(schema) : schema);
  for (const [name, schema] of Object.entries(schemas)) schemas[name] = rewrite(schema, inside);
  return { ...doc, paths: rewrite(doc.paths, inside), components: doc.components };
}

/** Rust의 anyOf는 모든 필드를 가진 struct가 되어 한쪽만 온 값을 읽지 못한다. oneOf는 맞는 것을 차례로 찾는 enum이 된다. */
const withoutAnyOf = (doc) => rewrite(doc, ({ anyOf, ...schema }) => (!anyOf ? schema : schema.oneOf || anyOf.filter((s) => !isNull(s)).length < 2 ? { ...schema, anyOf } : { ...schema, oneOf: anyOf }));

/** oneOf: [{ required: [a] }, { required: [b] }]처럼 필수 필드만 다르게 적은 것. 모양은 하나이므로 바깥의 객체로 읽는다. */
const CONDITION = ['required', 'title', 'description', 'type', 'not'];
export function withoutCondition(schema) {
  const key = listOf(schema);
  if (!key || !(schema.properties || schema.allOf) || !schema[key].every((s) => (s.required || s.not) && Object.keys(s).every((word) => CONDITION.includes(word)))) return schema;
  const { [key]: list, ...rest } = schema;
  return rest;
}
const withoutConditions = (doc) => rewrite(doc, withoutCondition);

/** allOf: [공통 필드, { oneOf: [...] }]로 적은 것을 oneOf와 나란히 적은 필드로 바꾼다. 생성기는 모든 갈래의 필드가 다 있어야 하는 객체로 읽는다. */
const withoutSharedPart = (doc, wanted) => rewrite(doc, (schema) => {
  if (!schema.allOf || listOf(schema)) return schema;
  const seen = (part) => { let one = part; for (let n = 0; one?.$ref && n < 20; n++) one = pointed(doc, one.$ref); return one; };
  const parts = schema.allOf.map((part) => ({ part, target: seen(part) })), unions = parts.filter(({ target }) => listOf(target)), [union] = unions;
  // 갈래가 거꾸로 이 스키마를 allOf로 잇는 스펙은 부모와 자식을 적은 것이다.
  if (unions.length !== 1 || !wanted(union.target) || (parts.length === 1 && !schema.properties) || union.target[listOf(union.target)].some((s) => s.$ref && union.part.$ref && extendsRef(pointed(doc, s.$ref), union.part.$ref))) return schema;
  const { allOf, ...rest } = schema, shared = objectFields(doc, { ...rest, type: 'object', allOf: parts.filter((one) => one !== union).map(({ part }) => part) }), key = listOf(union.target);
  if (!shared) return schema;
  return { ...rest, type: 'object', properties: { ...union.target.properties, ...shared.properties }, required: [...new Set([...(union.target.required ?? []), ...shared.required])], [key]: union.target[key], ...(union.target.discriminator && { discriminator: union.target.discriminator }) };
});

/** Go, Rust, TypeScript의 생성 코드는 oneOf와 나란히 적은 필드를 버린다. 그 필드를 갈래마다 넣는다. Kotlin과 Java는 하위 타입을 만드는 discriminator가 있을 때만 그렇다. */
function withCommonFields(source, wanted = () => true) {
  const doc = withoutSharedPart(source, wanted);
  const schemas = { ...doc.components?.schemas }, added = {}, moved = new Map();
  const next = rewrite(doc, function change(schema) {
    const key = listOf(schema), list = schema[key]?.filter((s) => !isNull(s)) ?? [];
    if (!schema.properties || !list.length || !wanted(schema)) return schema;
    const fields = list.map((s) => objectFields(doc, s)), { properties, required = [], ...rest } = schema;
    if (fields.includes(undefined)) return schema;
    const place = (s, { properties: own, required: needed }) => {
      const left = Object.fromEntries(Object.entries(properties).filter(([name]) => !Object.hasOwn(own, name))), must = required.filter((name) => !needed.includes(name));
      if (!Object.keys(left).length && !must.length) return s;
      const whole = { type: 'object', properties: rewrite({ properties: { ...left, ...own } }, change).properties, required: [...new Set([...required, ...needed])] }, name = nameOf(s.$ref);
      if (!name) return { ...(s.description && { description: s.description }), ...whole };
      // 이름 있는 갈래는 다른 곳에서도 쓰므로 그대로 두고, 필드를 더한 것을 따로 만든다.
      const text = `${name}\n${JSON.stringify(whole)}`;
      if (!moved.has(text)) { const to = fresh(schemas, `${name}WithCommon`); schemas[to] = added[to] = whole; moved.set(text, refTo(to)); }
      return { $ref: moved.get(text) };
    };
    const placed = new Map(list.map((s, i) => [s, place(s, fields[i])])), renamed = new Map([...placed].filter(([s]) => s.$ref).map(([s, to]) => [s.$ref, to.$ref]));
    return { ...rest, [key]: schema[key].map((s) => placed.get(s) ?? s), ...(schema.discriminator?.mapping && { discriminator: { ...schema.discriminator, mapping: mappingOf(Object.entries(schema.discriminator.mapping).map(([value, to]) => [value, renamed.get(to) ?? to])) } }) };
  });
  return Object.keys(added).length ? { ...next, components: { ...next.components, schemas: { ...next.components?.schemas, ...added } } } : next;
}

/** TypeScript의 생성 코드는 anyOf를 모든 필드가 필수인 객체로 만들어 한쪽만 온 값을 읽지 못한다. 어느 갈래에나 있는 필드만 필수로 둔다. */
const looseAnyOf = (doc) => rewrite(doc, function change(schema) {
  const { anyOf, ...rest } = schema, list = anyOf?.filter((s) => !isNull(s)) ?? [];
  if (list.length < 2 || rest.oneOf) return schema;
  if (schema.discriminator || list.some((s) => !objectFields(doc, s))) return { ...rest, oneOf: anyOf };
  const { properties, required } = merged(doc, list);
  return { ...rest, type: 'object', properties: rewrite({ properties }, change).properties, required, ...(list.length < anyOf.length && { nullable: true }) };
});

const withKinds = (doc) => withParents(withCommonFields(doc, (schema) => Boolean(schema.discriminator)));
const SHAPES = { rust: (doc) => withoutAnyOf(withCommonFields(doc)), go: (doc) => withoutParents(withCommonFields(doc)), typescript: (doc) => looseAnyOf(withCommonFields(doc)), kotlin: withKinds, java: withKinds };
export function unions(doc, language) {
  if (!/"(oneOf|anyOf|discriminator)":/.test(JSON.stringify(doc))) return doc;
  return (SHAPES[language] ?? ((same) => same))(complete(withoutConditions(structuredClone(doc))));
}
