// 응답 본문 검사. 스펙의 pattern이 오래 걸려도 서버가 멈추지 않게 worker thread에서 실행한다.
import { parentPort, workerData } from 'node:worker_threads';
import Ajv from 'ajv';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';

/** 값이 스키마가 아니라 데이터인 키워드와, 키가 키워드가 아니라 이름인 키워드 */
const DATA = ['example', 'examples', 'default', 'enum', 'const'], NAMED = ['properties', 'patternProperties', 'dependentSchemas', '$defs', 'definitions', 'schemas'];
const eachValue = (node, change) => Object.fromEntries(Object.entries(node).map(([k, v]) => [k, change(k, v)]));

/** OpenAPI 3.0에만 있는 표현을 JSON Schema의 모양으로 바꾼다. */
function normalized(node) {
  if (Array.isArray(node)) return node.map(normalized);
  if (!node || typeof node !== 'object') return node;
  const { nullable, ...out } = eachValue(node, (k, v) => (DATA.includes(k) ? v : NAMED.includes(k) && v && typeof v === 'object' ? eachValue(v, (_, one) => normalized(one)) : normalized(v)));
  for (const [flag, limit] of [['exclusiveMinimum', 'minimum'], ['exclusiveMaximum', 'maximum']]) {
    if (out[flag] === true) { out[flag] = out[limit]; delete out[limit]; } else if (out[flag] === false) delete out[flag];
  }
  // 응답에는 writeOnly 필드가 없다.
  if (Array.isArray(out.required)) out.required = out.required.filter((name) => node.properties?.[name]?.writeOnly !== true);
  if (nullable !== true) return out;
  if (typeof out.type === 'string' && !out.enum) return { ...out, nullable };
  // ajv는 type이 없는 nullable을 읽지 못한다. $ref나 allOf에 nullable을 붙인 스키마가 여기에 해당한다.
  return { if: { not: { type: 'null' } }, then: out };
}

const kind = (value) => (value === null ? 'null' : Array.isArray(value) ? 'array' : Number.isInteger(value) ? 'integer' : typeof value);

function message(error, body) {
  const value = error.instancePath.split('/').slice(1).reduce((node, key) => node?.[key.replaceAll('~1', '/').replaceAll('~0', '~')], body);
  const at = error.instancePath || '/';
  if (error.keyword === 'required') return `${at}: required property '${error.params.missingProperty}' not found`;
  if (error.keyword === 'type') return `${at}: ${kind(value)} found, ${[error.params.type].flat().join(' or ')} expected`;
  if (error.keyword === 'enum') return `${at}: does not have a value in the enumeration ${JSON.stringify(error.params.allowedValues)}`;
  return `${at}: ${error.message}`;
}

const { openapi, components, schema, body } = workerData;
try {
  const Class = String(openapi).startsWith('3.0') ? Ajv : Ajv2020;
  const ajv = new Class({ strict: false, allErrors: true, validateSchema: false, logger: false });
  addFormats(ajv);
  const validate = ajv.compile({ ...normalized(schema), components: normalized(components) });
  parentPort.postMessage(validate(body) ? [] : validate.errors.filter((e) => e.keyword !== 'if').slice(0, 20).map((e) => message(e, body)));
} catch (e) {
  parentPort.postMessage([`The response schema could not be compiled: ${e.message}`]);
}
