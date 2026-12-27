// 스키마에서 잘못 적었을 가능성이 높은 곳을 찾는다. 이런 스펙도 읽을 수는 있어서, 적은 사람이 뜻한 제약이 빠진 채 등록되고 코드로 만들어진다.
import { didYouMean } from './discovery/near.js';
import { HOLDS_LIST, HOLDS_NAMED, HOLDS_ONE } from './readable.js';
import { enumFits } from './safety.js';

const TYPES = ['string', 'number', 'integer', 'boolean', 'object', 'array', 'null'];
const KEYWORDS = ['type', 'format', 'title', 'description', 'default', 'example', 'examples', 'deprecated', 'readOnly', 'writeOnly', 'nullable', 'enum', 'const', 'multipleOf', 'maximum', 'minimum',
  'exclusiveMaximum', 'exclusiveMinimum', 'maxLength', 'minLength', 'pattern', 'maxItems', 'minItems', 'uniqueItems', 'contains', 'minContains', 'maxContains', 'maxProperties', 'minProperties', 'required',
  'properties', 'patternProperties', 'additionalProperties', 'propertyNames', 'unevaluatedProperties', 'unevaluatedItems', 'dependentRequired', 'dependentSchemas', 'dependencies', 'items', 'prefixItems',
  'additionalItems', 'allOf', 'oneOf', 'anyOf', 'not', 'if', 'then', 'else', 'discriminator', 'xml', 'externalDocs', 'contentEncoding', 'contentMediaType', 'contentSchema', '$ref', '$defs', 'definitions'];
const LIMITS = [['minimum', 'maximum'], ['minLength', 'maxLength'], ['minItems', 'maxItems'], ['minProperties', 'maxProperties']];
const DATA = ['example', 'examples', 'default', 'enum', 'const'];
const isMap = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

const FITS = {
  string: (v) => typeof v === 'string', number: (v) => typeof v === 'number', integer: Number.isInteger, boolean: (v) => typeof v === 'boolean',
  object: isMap, array: Array.isArray, null: (v) => v === null,
};
const readsAsPattern = (text) => ['u', ''].some((flags) => { try { return new RegExp(text, flags); } catch { return false; } });

/** 스키마 하나에서 찾은 것. combined는 allOf처럼 다른 스키마와 함께 쓰는 조각인가. 조각의 required에는 다른 조각의 필드를 적을 수 있다. */
function inSchema(schema, combined) {
  const found = [], add = (key, message) => found.push({ key, message });
  for (const key of Object.keys(schema)) {
    if (key.startsWith('x-') || key.startsWith('$') || KEYWORDS.includes(key)) continue;
    const near = didYouMean(key, KEYWORDS);
    if (near) add(key, `${key} is not a schema keyword, so it has no effect.${near}`);
  }
  const types = [schema.type ?? []].flat();
  for (const type of types) if (!TYPES.includes(type)) add('type', `${type} is not a type.${didYouMean(type, TYPES) || ` Write one of ${TYPES.slice(0, 6).join(', ')}`}`);
  if (isMap(schema.properties) && !combined && !schema.$ref && !HOLDS_LIST.some((key) => schema[key])) {
    const names = Object.keys(schema.properties);
    for (const name of schema.required ?? []) if (!names.includes(name)) add('required', `required names ${name}, but properties has no such field.${didYouMean(name, names)}`);
  }
  if (schema.enum?.length === 0) add('enum', 'enum has no values, so no value is allowed. Write the values or remove enum');
  // 코드에 문자열로 들어갈 값은 code-safe 규칙이 이미 알린다.
  if (schema.enum && enumFits(schema) && types.length && types.every((type) => TYPES.includes(type))) {
    const wrong = schema.enum.find((v) => !(v === null && schema.nullable) && !types.some((type) => FITS[type](v)));
    if (wrong !== undefined) add('enum', `enum has ${JSON.stringify(wrong)}, but the type is ${types.join(' or ')}`);
  }
  if (typeof schema.pattern === 'string' && !readsAsPattern(schema.pattern)) add('pattern', `pattern is not a regular expression that JavaScript can read: ${schema.pattern}`);
  for (const [low, high] of LIMITS) if (schema[low] > schema[high]) add(low, `${low} ${schema[low]} is greater than ${high} ${schema[high]}, so no value is allowed`);
  return found;
}

/** 문서의 모든 스키마에서 찾은 것과 그 위치. type이 JSON이면 문서 자체가 스키마다. */
export function mistakes(doc, type) {
  const found = [], seen = new Set();
  const schema = (node, path, combined = false) => {
    if (!isMap(node) || seen.has(node)) return;
    seen.add(node);
    for (const { key, message } of inSchema(node, combined)) found.push({ path: [...path, key], message });
    below(node, path);
  };
  const below = (node, path) => {
    for (const [name, value] of Object.entries(node ?? {})) {
      if (value === null || typeof value !== 'object' || name.startsWith('x-') || DATA.includes(name)) continue;
      const key = Array.isArray(node) ? Number(name) : name, next = [...path, key];
      if (HOLDS_ONE.includes(key)) schema(value, next);
      else if (HOLDS_LIST.includes(key) && Array.isArray(value)) value.forEach((v, i) => schema(v, [...next, i], true));
      else if (HOLDS_NAMED.includes(key)) for (const [field, v] of Object.entries(value)) schema(v, [...next, field]);
      else below(value, next);
    }
  };
  if (type === 'JSON') schema(doc, []); else below(doc, []);
  return found;
}
