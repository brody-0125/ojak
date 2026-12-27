// policy.yaml과 환경 변수의 값을 확인한다. 이름을 잘못 적은 상한이나 보존 기간이 조용히 빠지면 규칙이 적용되지 않은 채 통과하므로, 틀린 항목을 모두 알리고 멈춘다.
import { readYaml } from './yamldoc.js';
import { fail } from './fail.js';
import { nearest } from './discovery/near.js';

const WHERE = 'platform/policy.yaml';
export const isMap = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const isText = (value) => typeof value === 'string' && value.trim() !== '';
const isWhole = (min) => (value) => Number.isInteger(value) && value >= min;
export const isUrl = (value) => isText(value) && /^https?:\/\//.test(value) && URL.canParse(value);

/** 값 하나의 규칙. expected는 오류에 그대로 보인다. */
const value = (test, expected) => ({ test, expected });
const text = value(isText, 'text. Put a value such as "1.10" in quotes');
const url = value(isUrl, 'an address that starts with http:// or https://');
const whole = value(isWhole(1), 'a whole number of 1 or more');
const texts = value((v) => Array.isArray(v) && v.every(isText), 'a list of text, such as [a, b]');
const oneOf = (...names) => value((v) => names.includes(v), names.join(' or '));
/** 이름이 정해진 항목. optional에 적은 것만 생략할 수 있다. */
const fields = (required, optional = {}) => ({ required, optional });
/** 이름을 자유롭게 적는 항목 */
const named = (each) => ({ each });

const COMPRESSION = ['none', 'gzip', 'snappy', 'lz4', 'zstd'];
const RULES = fields({
  topicPrefix: value((v) => isText(v) && /^([a-z][a-z0-9]*\.)+$/.test(v), 'a prefix that ends with a dot, such as commerce.'),
  deployGate: named(oneOf('report', 'block')),
  http: fields({ defaults: fields({ timeoutMs: whole, attemptMs: whole, attempts: whole }), limits: fields({ timeoutMs: whole, attempts: whole }, { attemptMs: whole }) }),
  delivery: fields({
    body: oneOf('plain'),
    compression: value((v) => Array.isArray(v) && v.length > 0 && v.every((c) => COMPRESSION.includes(c)), `a list of ${COMPRESSION.join(', ')}`),
    headers: texts,
    attempts: fields({ default: whole, min: whole, max: whole }),
    partitions: fields({ default: whole, min: whole }),
    replicas: whole,
    deadLetter: fields({ partitions: whole, days: whole }),
    freshness: value((v) => isText(v) && /^P(?=.)(\d+D)?(T(?=.)(\d+H)?(\d+M)?(\d+S)?)?$/.test(v), 'an ISO 8601 duration, such as PT1M'),
  }),
  retention: fields({ default: whole, max: fields({ none: whole, indirect: whole, direct: whole }) }),
  runtime: fields({
    java: fields({ package: text, artifact: text, version: text }),
    typescript: fields({ package: text, version: text }),
    go: fields({ package: text, version: text }),
    rust: fields({ kafka: text, http: text, version: text }, { git: url, registry: text }),
  }, { distribution: oneOf('public', 'private') }),
  ci: fields({ project: text, ref: text, image: text }),
  registryGroup: value((v) => isText(v) && /^[\w.-]+$/.test(v), 'a name of letters, digits, dots, hyphens and underscores'),
}, {
  addresses: fields({}, { registry: url, keycloakRealm: url, mockServer: url, portal: url, tempo: url }),
  support: text,
  usage: fields({}, { ignoreGroups: texts, gateways: texts }),
  identity: fields({}, { header: text, tokens: texts }),
  contractTest: fields({}, { serviceKey: text, caller: text, tokens: named(fields({ issuer: url, client: text, secretEnv: text })), values: named(value((v) => ['string', 'number', 'boolean'].includes(typeof v), 'a single value')) }),
  approval: fields({}, { teams: named(texts), bots: texts, services: named(text) }),
  repositories: named(texts),
});

function check(rule, given, at, problems) {
  if (rule.test) { if (!rule.test(given)) problems.push(`${at} must be ${rule.expected}${given === undefined ? '' : `: ${JSON.stringify(given)}`}`); return; }
  if (!isMap(given)) { problems.push(`${at || 'The file'} must be a map of names and values`); return; }
  const below = (name) => (at ? `${at}.${name}` : name);
  if (rule.each) { for (const [name, v] of Object.entries(given)) check(rule.each, v, below(name), problems); return; }
  const known = { ...rule.required, ...rule.optional }, meant = new Set();
  for (const name of Object.keys(given).filter((n) => !Object.hasOwn(known, n))) {
    const near = nearest(name, Object.keys(known).filter((k) => !Object.hasOwn(given, k)));
    meant.add(near);
    problems.push(`${below(name)} is an unknown entry${near ? ` (did you mean ${near}?)` : `. Allowed entries: ${Object.keys(known).join(', ')}`}`);
  }
  for (const [name, inner] of Object.entries(known)) {
    if (given[name] !== undefined && given[name] !== null) check(inner, given[name], below(name), problems);
    else if (Object.hasOwn(rule.required, name) && !meant.has(name)) problems.push(`${below(name)} is missing`);
  }
}

/** 값마다 맞아도 서로 어긋나는 것 */
function disagreements({ runtime: { rust }, deployGate, http: { defaults, limits }, delivery: { attempts, partitions } }) {
  const found = [];
  if (Boolean(rust.git) === Boolean(rust.registry)) found.push('runtime.rust needs either git or registry, not both');
  if (!Object.keys(deployGate).length) found.push('deployGate needs at least one environment');
  for (const [name, limit] of Object.entries(limits)) if (defaults[name] > limit) found.push(`http.defaults.${name} ${defaults[name]} exceeds http.limits.${name} ${limit}`);
  if (defaults.attemptMs > defaults.timeoutMs) found.push(`http.defaults.attemptMs ${defaults.attemptMs} is longer than http.defaults.timeoutMs ${defaults.timeoutMs}`);
  if (attempts.default < attempts.min || attempts.default > attempts.max) found.push(`delivery.attempts.default ${attempts.default} is outside delivery.attempts.min ${attempts.min} to max ${attempts.max}`);
  if (partitions.default < partitions.min) found.push(`delivery.partitions.default ${partitions.default} is below delivery.partitions.min ${partitions.min}`);
  return found;
}

/** policy.yaml을 읽는다. 생략한 항목은 빈 값으로 채워, 읽는 쪽이 항목이 있는지 다시 확인하지 않게 한다. */
export function readPolicy(content) {
  const given = readYaml(content, WHERE);
  const problems = [];
  check(RULES, given, '', problems);
  if (!problems.length) problems.push(...disagreements(given));
  if (problems.length) fail(`${WHERE} has ${problems.length === 1 ? 'a problem' : `${problems.length} problems`}:\n${problems.map((p) => `- ${p}`).join('\n')}`);
  return {
    ...given,
    usage: { ignoreGroups: given.usage?.ignoreGroups ?? [], gateways: given.usage?.gateways ?? [] },
    identity: { header: given.identity?.header, tokens: given.identity?.tokens ?? [] },
    contractTest: { ...given.contractTest, tokens: given.contractTest?.tokens ?? {}, values: given.contractTest?.values ?? {} },
    approval: { teams: given.approval?.teams ?? {}, bots: given.approval?.bots ?? [], services: given.approval?.services ?? {} },
    repositories: given.repositories ?? {},
  };
}

/** 응답을 기다리는 시간. 숫자가 아니면 서버에 연결하지 못한 것처럼 보이므로 먼저 알린다. */
export function httpTimeout(env = process.env) {
  const given = env.OJAK_HTTP_TIMEOUT_MS || '30000';
  return /^[1-9]\d{0,8}$/.test(given) ? Number(given) : fail(`OJAK_HTTP_TIMEOUT_MS is a number of milliseconds of 1 or more: ${given}`);
}
