// 스키마에 맞는 값을 하나 만든다. API와 이벤트의 모의 응답, 계약 테스트의 요청에 쓴다.
import { pointed } from './contracts/openapi.js';
import { textFor } from './pattern.js';
import { branches } from './contracts/unions.js';

export const SAMPLES = { date: '2026-01-01', 'date-time': '2026-01-01T00:00:00Z', uuid: '00000000-0000-4000-8000-000000000000', time: '00:00:00Z', duration: 'P1D', email: 'user@example.com', uri: 'https://example.com', hostname: 'example.com', ipv4: '192.0.2.1', ipv6: '2001:db8::1', byte: 'ZXhhbXBsZQ==' };
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

/** 범위를 벗어나지 않는 숫자. 범위가 없으면 1이다. */
function numberOf(s) {
  const step = s.multipleOf ?? (s.type === 'integer' ? 1 : undefined), open = step ?? 0.5;
  const least = typeof s.exclusiveMinimum === 'number' ? s.exclusiveMinimum + open : s.minimum === undefined ? -Infinity : s.minimum + (s.exclusiveMinimum === true ? open : 0);
  const most = typeof s.exclusiveMaximum === 'number' ? s.exclusiveMaximum - open : s.maximum === undefined ? Infinity : s.maximum - (s.exclusiveMaximum === true ? open : 0);
  const value = Math.min(Math.max(1, least), most);
  if (!step) return value;
  const up = Math.ceil(value / step) * step;
  return up > most ? Math.floor(most / step) * step : up;
}
function textOf(s) {
  const value = SAMPLES[s.format] ?? 'example';
  if (typeof s.pattern === 'string' && !SAMPLES[s.format]) return textFor(s.pattern, s) ?? value;
  return SAMPLES[s.format] ? value : value.padEnd(s.minLength ?? 0, 'x').slice(0, s.maxLength ?? undefined);
}

/** 두 조각이 같은 객체 필드를 나누어 적었으면 안쪽까지 합친다. */
const merged = (a, b) => (isObject(a) && isObject(b) ? Object.fromEntries([...new Set([...Object.keys(a), ...Object.keys(b)])].map((k) => [k, !Object.hasOwn(a, k) ? b[k] : !Object.hasOwn(b, k) ? a[k] : merged(a[k], b[k])])) : b);

/** discriminator의 필드에 고른 스키마의 값을 넣는다. */
const chosen = (value, { discriminator }, kind) => (isObject(value) && kind !== undefined ? { ...value, [discriminator.propertyName]: kind } : value);

/**
 * 스키마에 맞는 값 하나. 적어 둔 예시를 먼저 쓴다.
 * 자기 자신을 참조하는 자리는 다시 펼치지 않고 비운다. 그 자리의 값은 undefined다.
 * unused는 뺄 필드의 표시다. 요청은 readOnly, 응답은 writeOnly다.
 */
export function sampleOf(doc, schema, { unused, opened = [], part = false } = {}) {
  if (schema?.$ref) {
    if (opened.includes(schema.$ref)) return undefined;
    const open = [...opened, schema.$ref], found = pointed(doc, schema.$ref);
    // discriminator가 고르는 스키마는 그 값이 맞아야 읽을 수 있다. 부모만 가리키면 자식 하나로 만든다.
    const [child] = part ? [] : branches(doc, found, schema.$ref).filter(([, ref]) => ref !== schema.$ref && !found.oneOf && !found.anyOf && !opened.includes(ref));
    if (child) return chosen(sampleOf(doc, { $ref: child[1] }, { unused, opened: open.slice(0, -1) }), found, child[0]);
    const value = sampleOf(doc, found, { unused, opened: open });
    if (part) return value;
    const parent = (found?.allOf ?? []).map((p) => p?.$ref).find((ref) => ref && pointed(doc, ref)?.discriminator);
    return parent ? chosen(value, pointed(doc, parent), branches(doc, pointed(doc, parent), parent).find(([, ref]) => ref === schema.$ref)?.[0]) : value;
  }
  const s = schema;
  if (!isObject(s)) return undefined;
  const written = s.example ?? s.examples?.[0] ?? s.default ?? s.enum?.find((v) => v !== null);
  if (written !== undefined || s.const !== undefined) return written ?? s.const;
  const inner = (child, part) => sampleOf(doc, child, { unused, opened, part }), type = [s.type].flat().find((t) => t !== 'null');
  const variant = (s.oneOf ?? s.anyOf)?.find((v) => v?.type !== 'null');
  if (s.allOf || variant) {
    const { allOf = [], oneOf, anyOf, ...own } = s, parts = [...allOf, ...(variant ? [variant] : []), own], values = parts.map((p) => inner(p, allOf.includes(p))).filter((v) => v !== undefined);
    if (values.some(isObject)) return chosen(values.filter(isObject).reduce(merged, {}), s, branches(doc, s).find(([, ref]) => ref === variant?.$ref)?.[0]);
    // 글자나 숫자의 조건을 나누어 적었으면 조건을 모아서 만든다.
    const flat = parts.map((part) => (part?.$ref ? pointed(doc, part.$ref) : part)), plain = flat.every((part) => isObject(part) && !part.allOf && !part.oneOf && !part.anyOf);
    return plain && ['string', 'integer', 'number'].includes(flat.find((part) => part.type)?.type) ? inner(Object.assign({}, ...flat)) : values[0];
  }
  if (type === 'array' || s.items || s.prefixItems) {
    // 자리마다 타입이 다른 배열(OpenAPI 3.1)은 앞자리부터 하나씩 만든다.
    if (s.prefixItems) return s.prefixItems.map((child) => inner(child) ?? null);
    const item = s.maxItems === 0 ? undefined : inner(s.items ?? {});
    return item === undefined ? [] : Array(Math.min(Math.max(1, s.minItems ?? 1), 100)).fill(item);
  }
  if (type === 'object' || s.properties || s.additionalProperties) {
    // 타입을 적지 않은 필수 필드에는 아무 값이나 올 수 있다. 비우면 필수 필드가 없는 응답이 된다.
    const anything = (name, child) => (s.required?.includes(name) && isObject(child) && !child.$ref && !child.allOf && !child.oneOf && !child.anyOf && !child.not ? ([child.type].flat().includes('null') ? null : 'example') : undefined);
    const properties = Object.entries(s.properties ?? {}).filter(([, child]) => !unused || child?.[unused] !== true).map(([name, child]) => [name, inner(child) ?? anything(name, child)]).filter(([, v]) => v !== undefined);
    const each = !properties.length && isObject(s.additionalProperties) ? inner(s.additionalProperties) : undefined;
    return Object.fromEntries(each === undefined ? properties : Array.from({ length: Math.min(Math.max(1, s.minProperties ?? 1), 100) }, (_, i) => [i ? `key${i + 1}` : 'key', each]));
  }
  if (type === 'integer' || type === 'number') return numberOf({ ...s, type });
  return { boolean: true, string: textOf(s) }[type] ?? (s.format ? textOf(s) : undefined);
}
