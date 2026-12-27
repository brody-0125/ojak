// ojak.yaml의 uses.<서비스>.headers를 검사하고, 네 언어의 공통 코드가 그대로 실행할 수 있는 규칙으로 바꾼다.
// 알고리즘, 기본값, 서명 문자열의 형식은 여기에서만 정한다.
import { fail } from './fail.js';
import { target } from './contracts/openapi.js';

export const ALGORITHMS = ['hmac-sha256', 'hmac-sha512', 'hmac-sha1', 'sha256', 'sha512', 'jwt-hs256', 'jwt-hs512'];
export const KINDS = ['env', 'file', 'value', 'sign', 'provider'];
/** 공통 코드와 HTTP가 직접 정하는 헤더 */
export const RESERVED = ['x-service-key', 'traceparent', 'host', 'content-length', 'content-type', 'connection', 'transfer-encoding'];
export const SIGN = ['account', 'accountEnv', 'saltEnv', 'saltFile', 'saltEncoding', 'algorithm', 'expiresInSeconds', 'timeUnit', 'message', 'token', 'encoding', 'claims'];
const NAME = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;
const VARIABLE = /^[A-Za-z_][A-Za-z0-9_]*$/;
/** 헤더에 넣을 수 있는 값: 화면에 보이는 ASCII와 공백, 탭 */
export const SAFE_VALUE = /^[\t\x20-\x7e]*$/;
const isMap = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const placeholders = (text) => [...text.matchAll(/\{([^{}]*)\}/g)].map((m) => m[1]);

function signRule(given, where) {
  if (!isMap(given)) fail(`${where}: sign is a map such as { account: order, saltEnv: PAYMENT_SALT }`);
  if ('salt' in given) fail(`${where}: do not write the salt in ojak.yaml. Put it in an environment variable or a file and name it with saltEnv or saltFile`);
  const unknown = Object.keys(given).filter((k) => !SIGN.includes(k));
  if (unknown.length) fail(`${where}: unknown entries in sign: ${unknown.join(', ')}. Allowed entries: ${SIGN.join(', ')}`);
  const one = (a, b) => { if ((given[a] === undefined) === (given[b] === undefined)) fail(`${where}: sign needs exactly one of ${a} and ${b}`); };
  one('account', 'accountEnv');
  one('saltEnv', 'saltFile');
  for (const key of ['account', 'saltFile', 'message', 'token']) if (given[key] !== undefined && typeof given[key] !== 'string') fail(`${where}: ${key} is a text`);
  for (const key of ['accountEnv', 'saltEnv']) if (given[key] !== undefined && !VARIABLE.test(given[key])) fail(`${where}: ${key} is the name of an environment variable`);
  const choose = (key, allowed, fallback) => { const v = given[key] ?? fallback; return allowed.includes(v) ? v : fail(`${where}: ${key} is one of ${allowed.join(', ')}: ${v}`); };
  const algorithm = choose('algorithm', ALGORITHMS, 'hmac-sha256'), jwt = algorithm.startsWith('jwt-');
  const ttl = given.expiresInSeconds ?? 0;
  if (given.expiresInSeconds !== undefined && !(Number.isInteger(ttl) && ttl > 0)) fail(`${where}: expiresInSeconds is a whole number of 1 or more`);
  const unused = jwt ? ['message', 'token', 'encoding', 'timeUnit'].filter((k) => given[k] !== undefined) : given.claims !== undefined ? ['claims'] : [];
  if (unused.length) fail(`${where}: ${algorithm} does not use ${unused.join(', ')}`);
  const message = jwt ? '' : given.message ?? '{account}', token = jwt ? '' : given.token ?? '{signature}';
  let claims = '';
  if (jwt && given.claims !== undefined) {
    if (!isMap(given.claims) || !Object.values(given.claims).every((v) => ['string', 'number', 'boolean'].includes(typeof v))) fail(`${where}: claims is a map of fixed texts, numbers or booleans`);
    const taken = Object.keys(given.claims).filter((k) => ['sub', 'iat', 'exp'].includes(k));
    if (taken.length) fail(`${where}: ojak sets ${taken.join(', ')}, so claims cannot`);
    claims = Object.entries(given.claims).map(([k, v]) => `,${JSON.stringify(k)}:${JSON.stringify(v)}`).join('');
  }
  if (!jwt) {
    const allowed = { message: ['account', 'issuedAt', 'expiresAt', ...(algorithm.startsWith('sha') ? ['salt'] : [])], token: ['account', 'issuedAt', 'expiresAt', 'signature'] };
    for (const [key, text] of Object.entries({ message, token })) {
      const bad = placeholders(text).filter((p) => !allowed[key].includes(p));
      if (bad.length) fail(`${where}: ${key} cannot use ${bad.map((p) => `{${p}}`).join(', ')}. It can use ${allowed[key].map((p) => `{${p}}`).join(', ')}`);
    }
    const uses = (text, name) => text.includes(`{${name}}`);
    // sha256과 sha512는 키를 쓰지 않으므로 salt가 message에 들어가야 서명에 쓰인다.
    if (algorithm.startsWith('sha')) {
      if (!uses(message, 'salt')) fail(`${where}: ${algorithm} signs without a key, so message must contain {salt}. Example: message: "{salt}{account}"`);
      if ((given.saltEncoding ?? 'text') !== 'text') fail(`${where}: ${algorithm} puts the salt into message as written, so saltEncoding is text`);
    }
    const expires = uses(message, 'expiresAt') || uses(token, 'expiresAt');
    if (expires !== ttl > 0) fail(`${where}: {expiresAt} and expiresInSeconds are used together`);
    if (!uses(token, 'signature')) fail(`${where}: token must contain {signature}`);
    for (const name of ['account', 'issuedAt', 'expiresAt']) if (uses(token, name) && !uses(message, name)) fail(`${where}: token contains {${name}}, so message must contain it too. Otherwise the receiver accepts a changed ${name}`);
    if (!SAFE_VALUE.test(token.replace(/\{[^{}]*\}/g, '') + (given.account !== undefined && uses(token, 'account') ? given.account : ''))) fail(`${where}: the token would contain characters that cannot be put into a header`);
  }
  const rule = {
    account: given.account ?? '', accountEnv: given.accountEnv ?? '', saltEnv: given.saltEnv ?? '', saltFile: given.saltFile ?? '',
    saltEncoding: choose('saltEncoding', ['text', 'hex', 'base64'], 'text'), algorithm, expiresInSeconds: ttl,
    milliseconds: choose('timeUnit', ['seconds', 'milliseconds'], 'seconds') === 'milliseconds',
    message, token, encoding: choose('encoding', ['hex', 'base64', 'base64url'], 'hex'), claims,
  };
  // 시각이 들어가거나 salt 파일이 바뀔 수 있으면 요청마다 새로 만든다.
  return { ...rule, perRequest: jwt || /\{(issuedAt|expiresAt)\}/.test(message + token) || rule.saltFile !== '' };
}

/** ojak.yaml의 헤더 map을 [{ name, kind, source, sign }]으로 */
export function headerRules(given, where) {
  if (given === null || given === undefined) return [];
  if (!isMap(given)) fail(`${where} is a map of header names such as X-Caller-Token: { env: PAYMENT_TOKEN }`);
  const seen = new Set();
  return Object.entries(given).map(([name, value]) => {
    const at = `${where}.${name}`, lower = name.toLowerCase();
    if (!NAME.test(name)) fail(`${at}: this is not a header name`);
    if (RESERVED.includes(lower)) fail(`${at}: ojak and HTTP set this header, so it cannot be set here`);
    if (seen.has(lower)) fail(`${at}: the header is listed twice`);
    seen.add(lower);
    const kinds = isMap(value) ? Object.keys(value) : [];
    if (kinds.length !== 1 || !KINDS.includes(kinds[0])) fail(`${at} is a map with one of ${KINDS.join(', ')}. Example: ${name}: { env: PAYMENT_TOKEN }`);
    const [kind] = kinds, source = value[kind];
    if (kind === 'sign') return { name, kind, source: '', sign: signRule(source, at) };
    if (typeof source !== 'string' || !source) fail(`${at}: ${kind} is a text`);
    if (kind === 'env' && !VARIABLE.test(source)) fail(`${at}: env is the name of an environment variable`);
    if (kind === 'value' && !SAFE_VALUE.test(source)) fail(`${at}: the value contains characters that cannot be put into a header`);
    return { name, kind, source, sign: null };
  });
}

/** 스펙의 securitySchemes에서 헤더로 받는 자격 증명의 이름. 이 이름은 ojak.yaml에 값을 적지 못한다. */
export const secretHeaders = (doc) => Object.values(doc.components?.securitySchemes ?? {}).flatMap((s) => {
  if (s.type === 'apiKey') return s.in === 'header' && typeof s.name === 'string' ? [s.name] : [];
  return ['http', 'oauth2', 'openIdConnect'].includes(s.type) ? ['Authorization'] : [];
});

/** 쓰는 API가 인자로 받는 헤더. 확장 헤더가 같은 이름이면 호출하는 코드가 넣은 값을 덮는다. */
const parameterHeaders = (doc) => Object.values(doc.paths ?? {}).flatMap((item) => [item, ...Object.values(item)]).flatMap((node) => (Array.isArray(node?.parameters) ? node.parameters : []))
  .map((p) => target(p, doc))
  .filter((p) => p?.in === 'header' && typeof p.name === 'string').map((p) => p.name);

export function requireAllowedHeaders(service, doc, rules) {
  const lower = (names) => new Set(names.map((n) => n.toLowerCase()));
  const parameters = lower(parameterHeaders(doc)), secrets = lower(secretHeaders(doc));
  const taken = rules.filter((r) => parameters.has(r.name.toLowerCase()));
  if (taken.length) fail(`uses.${service}.headers: ${taken.map((r) => r.name).join(', ')} is a parameter of an API of ${service}, so it would replace the value the calling code passes. Remove it from ojak.yaml`);
  const bad = rules.filter((r) => r.kind === 'value' && secrets.has(r.name.toLowerCase()));
  if (bad.length) fail(`uses.${service}.headers: the spec of ${service} takes ${bad.map((r) => r.name).join(', ')} as a credential, so it cannot be written in ojak.yaml with value. Use env, file, sign or provider`);
}
