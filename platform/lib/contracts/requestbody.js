// 모의 서버는 어떤 본문을 보내도 예시로 답한다. 본문이 스펙과 다르면 보내기 전에 알린다.
import Ajv from 'ajv';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { target } from './openapi.js';

/** 요청에 쓰는 스키마. 서버만 채우는 필드는 요구하지 않고, 오래 걸릴 수 있는 정규식은 확인하지 않는다. */
function forRequest(schema) {
  if (Array.isArray(schema)) return schema.map(forRequest);
  if (!schema || typeof schema !== 'object') return schema;
  const { pattern, properties, required, ...rest } = schema;
  const out = Object.fromEntries(Object.entries(rest).map(([key, value]) => [key, ['items', 'prefixItems', 'additionalProperties', 'allOf', 'oneOf', 'anyOf', 'not'].includes(key) ? forRequest(value) : value]));
  if (properties) out.properties = Object.fromEntries(Object.entries(properties).map(([name, value]) => [name, forRequest(value)]));
  // 3.0은 경계를 빼는지를 참과 거짓으로 적는다.
  for (const [flag, bound] of [['exclusiveMinimum', 'minimum'], ['exclusiveMaximum', 'maximum']]) if (typeof out[flag] === 'boolean') { if (out[flag]) { out[flag] = out[bound]; delete out[bound]; } else delete out[flag]; }
  if (Array.isArray(required)) out.required = required.filter((name) => !properties?.[name]?.readOnly);
  return out;
}
// Render literal names separately from array indices. Ajv uses JSON Pointer
// (RFC 6901); the parent value determines whether a token is an array index.
function fieldPath(at, name, array = false) {
  if (array) return `${at}[${name}]`;
  return /^[\p{L}_$][\p{L}\p{N}_$-]*$/u.test(name)
    ? (at ? `${at}.${name}` : name) : `${at}[${JSON.stringify(name)}]`;
}
function pointerPath(pointer, body) {
  let at = '', value = body;
  for (const token of pointer.split('/').slice(1)) {
    const name = token.replaceAll('~1', '/').replaceAll('~0', '~');
    at = fieldPath(at, name, Array.isArray(value));
    value = value && typeof value === 'object' && Object.hasOwn(value, name) ? value[name] : undefined;
  }
  return at || 'the body';
}

/** 스펙에 없는 필드. 보내도 되지만 대개 이름을 잘못 적은 것이다. 합친 스키마는 이름을 모두 알 수 없어 보지 않는다. */
function unknownFields(doc, node, value, at = '') {
  const schema = target(node, doc);
  if (Array.isArray(value)) return value.flatMap((v, i) => unknownFields(doc, schema?.prefixItems?.[i] ?? schema?.items, v, fieldPath(at, i, true)));
  if (!schema?.properties || schema.allOf || schema.oneOf || schema.anyOf || schema.additionalProperties || !value || typeof value !== 'object') return [];
  return Object.entries(value).flatMap(([name, v]) => { const path = fieldPath(at, name); return Object.hasOwn(schema.properties, name) ? unknownFields(doc, schema.properties[name], v, path) : [`${path} is not in the spec`]; });
}

/** 본문이 스펙과 다른 점. 비어 있으면 맞다. JSON 본문을 받지 않는 API는 확인하지 않는다. */
export function bodyProblems(doc, op, body) {
  const request = target(op.requestBody, doc);
  if (!request) return body === undefined ? [] : ['this API takes no body'];
  if (body === undefined) return request.required ? ['it is required'] : [];
  const json = Object.entries(request.content ?? {}).find(([type]) => /[/+]json\b/.test(type))?.[1]?.schema;
  if (json == null) return [];
  const modern = /^3\.1(?:\.|$)/.test(doc.openapi);
  // Other explicitly declared dialects are outside this convenience check.
  if (modern && doc.jsonSchemaDialect && !['https://spec.openapis.org/oas/3.1/dialect/base', 'https://json-schema.org/draft/2020-12/schema'].includes(doc.jsonSchemaDialect)) return [];
  const schemas = Object.fromEntries(Object.entries(doc.components?.schemas ?? {}).map(([name, one]) => [name, forRequest(one)]));
  const schema = typeof json === 'boolean' ? json : { ...forRequest(json), components: { schemas } };
  const Validator = modern ? Ajv2020 : Ajv, ajv = new Validator({ strict: false, allErrors: true });
  addFormats(ajv);
  for (const name of ['byte', 'binary', 'password']) ajv.addFormat(name, true);
  let validate;
  // 여기서 읽지 못하는 스키마는 ojak lint가 알린다. 모의 호출까지 막지 않는다.
  try { validate = ajv.compile(schema); } catch { return []; }
  const wrong = validate(body) ? [] : validate.errors.map((e) => `${pointerPath(e.instancePath, body)} ${e.message}${e.params.allowedValues ? `: ${e.params.allowedValues.join(', ')}` : ''}`);
  return [...new Set([...unknownFields(doc, json, body), ...wrong])];
}
