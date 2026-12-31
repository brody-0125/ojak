// 서비스 사이의 REST 호출에 적용할 시간 제한과 재시도를 API마다 정한다.
// 공통값(policy.yaml), 제공 서비스의 힌트(x-client-policy), 사용 서비스의 예외(ojak.yaml의 http) 순으로 덮어쓴다.
import { readFileSync } from 'node:fs';
import { fail } from './fail.js';
import { effectiveParameters } from './contracts/openapi.js';
import { readPolicy } from './settings.js';

export const policy = readPolicy(readFileSync(new URL('../policy.yaml', import.meta.url), 'utf8'));

/** 배포 전 확인에서 깨지는 연동을 찾으면 멈출지(block) 알리기만 할지(report). 이름을 잘못 적은 환경은 통과시키지 않는다. */
export function deployGate(env, gates = policy.deployGate) {
  if (!Object.hasOwn(gates, env)) fail(`No such environment: ${env}. Available environments: ${Object.keys(gates).join(', ')}. Environments are listed under deployGate in platform/policy.yaml`, undefined, 'NOT_FOUND');
  return ['report', 'block'].includes(gates[env]) ? gates[env] : fail(`The value of ${env} under deployGate in policy.yaml is report or block: ${gates[env]}`);
}

/** 환경을 적지 않았을 때 보는 운영 환경 */
export const PRODUCTION = Object.hasOwn(policy.deployGate, 'prod') ? 'prod' : Object.keys(policy.deployGate).at(-1);

const VALUES = ['timeoutMs', 'attemptMs', 'attempts'];
const SAFE = ['get', 'head', 'put', 'delete'];

function values(given, where, allowed = VALUES) {
  for (const [key, value] of Object.entries(given)) {
    if (!allowed.includes(key)) fail(`${where}: unknown value: ${key}. Allowed values: ${allowed.join(', ')}`);
    if (key === 'idempotent' && typeof value !== 'boolean') fail(`${where}: x-client-policy.idempotent must be a boolean (true or false without quotes)`);
    if (VALUES.includes(key) && (!Number.isInteger(value) || value < 1)) fail(`${where}: ${key} is a whole number of 1 or more`);
  }
  return given;
}

/** 다시 보내도 결과가 같은 API인지 스펙으로 판단한다. 조회용 POST처럼 스펙만으로 알 수 없으면 제공 서비스가 idempotent를 적는다. */
export function repeatable(method, op, shared = [], doc = {}) {
  // Distinct OpenAPI spellings may refer to the same HTTP header. Do not infer repeatability from ambiguous declarations.
  const keys = effectiveParameters(doc, shared, op.parameters).filter((p) => p?.in === 'header' && p.name.toLowerCase() === 'idempotency-key');
  const keyed = keys.length === 1 && keys[0].required === true;
  return op['x-client-policy']?.idempotent ?? (SAFE.includes(method) || keyed);
}

export function callPolicies(service, doc, operations, exceptions = {}, { defaults, limits }, headers = []) {
  const unknown = Object.keys(exceptions).filter((id) => !operations.includes(id));
  if (unknown.length) fail(`http in ojak.yaml lists APIs that are not used: ${unknown.join(', ')} of ${service}`);
  return Object.entries(doc.paths).flatMap(([path, item]) => Object.entries(item).filter(([, op]) => operations.includes(op.operationId)).map(([method, op]) => {
    const id = op.operationId, { idempotent, ...hint } = values(op['x-client-policy'] ?? {}, `${id} in the spec of ${service}`, [...VALUES, 'idempotent']);
    const own = values(exceptions[id] ?? {}, `http ${service} ${id} in ojak.yaml`), safe = repeatable(method, op, item.parameters, doc);
    if (own.attempts > 1 && !safe) fail(`${id} of ${service} could be processed twice if sent again, so attempts cannot be raised. If resending is safe, the provider writes x-client-policy: { idempotent: true } in the spec`);
    const row = { ...defaults, ...hint, ...own };
    for (const [key, max] of Object.entries(limits)) if (row[key] > max) fail(`${id} of ${service}: ${key} ${row[key]} exceeds the platform limit of ${max}`);
    if (row.attemptMs > row.timeoutMs) fail(`${id} of ${service}: the per-attempt limit (attemptMs ${row.attemptMs}) is longer than the total limit (timeoutMs ${row.timeoutMs})`);
    return { method: method.toUpperCase(), path, timeoutMs: row.timeoutMs, attemptMs: row.attemptMs, attempts: safe ? row.attempts : 1, ...(headers.length && { headers }) };
  })).sort((a, b) => a.path.split('{').length - b.path.split('{').length); // /orders/recent가 /orders/{orderId}보다 먼저 맞아야 한다.
}

/** 이벤트를 처리하지 못했을 때 실패 토픽으로 보내기 전까지 처리하는 횟수. 구독하지 않으면 다시 처리할 일이 없다. */
export const deliveryAttempts = (p) => (p.consumes.length ? p.config.delivery?.attempts ?? policy.delivery.attempts.default : 1);
export function deliveryProblems(p, { min, max } = policy.delivery.attempts) {
  const attempts = p.config.delivery?.attempts;
  return attempts === undefined || (attempts >= min && attempts <= max) ? [] : [`The number of delivery attempts (delivery.attempts) must be ${min} to ${max}: ${attempts}`];
}
