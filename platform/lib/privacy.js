import { isType } from './contracts/fields.js';

// 스키마의 x-privacy 표시를 읽는다. direct는 그 값만으로 개인을 알 수 있고, indirect는 다른 정보와 합치면 알 수 있다.
export const LEVELS = ['none', 'indirect', 'direct'];
const SUSPICIOUS = /(email|phone|mobile|recipient|receiver|address|birth|password|memberid|postalcode|line[12]$|nickname|workerbadge)/i;
export const highest = (levels) => LEVELS[Math.max(0, ...levels.map((l) => LEVELS.indexOf(l)))];

/** 합친 스키마와 값의 타입까지 포함해, 같은 자리를 설명하는 하위 스키마 */
const parts = (schema) => ['allOf', 'oneOf', 'anyOf'].flatMap((k) => schema[k] ?? []);
const values = (schema) => (typeof schema.additionalProperties === 'object' ? schema.additionalProperties : undefined);

/** $ref를 푼 스키마에서 필드마다 표시된 등급을 모은다. */
export function privacyFields(schema, path = '') {
  if (!schema) return [];
  const here = schema['x-privacy'] ? [{ path, level: schema['x-privacy'] }] : [];
  const children = Object.entries(schema.properties ?? {}).flatMap(([k, v]) => privacyFields(v, path ? `${path}.${k}` : k));
  return [...here, ...children, ...parts(schema).flatMap((s) => privacyFields(s, path)), ...privacyFields(values(schema), `${path}{}`), ...privacyFields(schema.items, `${path}[]`)];
}
export const privacyLevel = (schema) => highest(privacyFields(schema).map((f) => f.level));

/** 이름으로 보아 개인정보인데 표시가 없는 필드. 값이 문자열일 때만 본다. */
export function unmarked(schema, path = '') {
  if (!schema) return [];
  return [...Object.entries(schema.properties ?? {}).flatMap(([k, v]) => {
    const at = path ? `${path}.${k}` : k;
    return isType(v, 'string') && !v['x-privacy'] && SUSPICIOUS.test(k.replaceAll('_', '')) && !/id$/i.test(k.replace(/member_?id$/i, '')) ? [at] : unmarked(v, at);
  }), ...parts(schema).flatMap((s) => unmarked(s, path)), ...unmarked(values(schema), `${path}{}`), ...unmarked(schema.items, `${path}[]`)];
}

/** 표시가 없는 필드와 적을 곳. OpenAPI의 확장 필드는 overlay 파일에, 나머지는 스키마에 적는다. */
export const unmarkedMessage = (field, where) => `A field that looks like personal data has no x-privacy: ${field}. Write ${LEVELS.slice(0, -1).join(', ')} or ${LEVELS.at(-1)} ${where}`;
