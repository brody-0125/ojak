// 생성 코드와 함께 쓰는 공통 코드. 주소, 인증, 시간 제한, 재시도, 오류, 추적만 맡는다.
import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';

export const TRACE_HEADER = 'traceparent';
const current = new AsyncLocalStorage<string>();
const VALID = /^00-(?!0{32})([0-9a-f]{32})-(?!0{16})([0-9a-f]{16})-([0-9a-f]{2})$/;

const childOf = (parent?: string) => {
  const [, traceId = randomBytes(16).toString('hex'), , flags = '01'] = VALID.exec(parent ?? '') ?? [];
  return `00-${traceId}-${randomBytes(8).toString('hex')}-${flags}`;
};

/** 다음으로 넘길 traceparent다. 예약 작업처럼 요청이 없으면 새로 만든다. */
export const traceparent = () => current.getStore() ?? childOf();
/** 받은 추적을 이어받아 실행한다. */
export const continueTrace = <T>(parent: string | undefined, work: () => T): T => current.run(childOf(parent), work);

/** 받은 W3C traceparent를 이어받아 실행하고, 끝나면 이 요청의 구간을 추적 서버로 보낸다. */
export function traced(service: string, handle: (req: IncomingMessage, res: ServerResponse) => unknown) {
  return (req: IncomingMessage, res: ServerResponse) => {
    const header = req.headers.traceparent, parent = typeof header === 'string' ? header : undefined;
    const context = childOf(parent), started = Date.now();
    const path = (req.url ?? '/').split('?')[0];
    if (path !== '/health') res.on('finish', () => {
      const [, traceId, spanId] = VALID.exec(context)!, ms = Date.now() - started;
      current.run(context, () => log(res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info', `${req.method} ${path} ${res.statusCode} ${ms}ms`, { caller: callerOf(req) }));
      record(service, {
        traceId, spanId, parentSpanId: VALID.exec(parent ?? '')?.[2], name: `${req.method} ${path}`, kind: 2,
        startTimeUnixNano: `${started}000000`, endTimeUnixNano: `${Date.now()}000000`,
        attributes: attributes({ 'http.request.method': req.method!, 'url.path': path, 'http.response.status_code': res.statusCode, 'ojak.caller': callerOf(req) }),
      });
    });
    return current.run(context, () => handle(req, res));
  };
}

/** 스택 뒤에 부른 주소와 원인을 차례로 적는다. 스택만 남기면 어느 주소에 왜 연결하지 못했는지 알 수 없다. */
function withCauses(error: Error): string {
  const lines = [error.stack ?? error.message];
  if (error instanceof RemoteError && error.request) lines.push(`Request: ${error.request}${error.status ? ` returned ${error.status}` : ''}`);
  let cause = error.cause;
  for (let depth = 0; cause && depth < 5; depth++) {
    // 주소가 둘인 이름(IPv4, IPv6)에 연결하지 못하면 이유가 errors에만 있다.
    lines.push(`Caused by: ${(cause instanceof AggregateError ? cause.errors : [cause]).map((e: unknown) => (e instanceof Error ? `${e.name}: ${e.message || (e as { code?: string }).code}` : String(e))).join('; ')}`);
    cause = cause instanceof Error ? cause.cause : undefined;
  }
  return lines.join('\n');
}

/** 한 줄에 JSON 하나씩 남긴다. 처리 중인 요청이나 이벤트의 추적 번호를 붙여, 로그에서 추적으로 넘어갈 수 있게 한다. */
export function log(level: 'info' | 'warn' | 'error', msg: string, extra: Record<string, unknown> = {}) {
  const error = extra.error instanceof Error ? withCauses(extra.error) : extra.error;
  console.log(JSON.stringify({ time: new Date().toISOString(), level, msg, trace_id: VALID.exec(current.getStore() ?? '')?.[1], ...extra, error }));
}

/** 개발용 서비스 키는 temp-서비스-key 형식이다. */
export const callerOf = (req: { headers: IncomingMessage['headers'] }) => /^temp-(.+)-key$/.exec(String(req.headers['x-service-key'] ?? ''))?.[1];

/** 계정을 salt로 서명해 토큰을 만드는 규칙. 기본값과 검사는 ojak이 정한다. */
export type SignRule = {
  account: string; accountEnv: string; saltEnv: string; saltFile: string; saltEncoding: string; algorithm: string;
  expiresInSeconds: number; milliseconds: boolean; message: string; token: string; encoding: string; claims: string; perRequest: boolean;
};
/** 요청에 붙일 확장 헤더 하나. kind는 env, file, value, sign, provider 가운데 하나다. */
export type HeaderRule = { name: string; kind: string; source: string; sign?: SignRule };
/** API 하나의 호출 방식. ojak이 스펙과 공통값으로 만든다. attempts가 1이면 다시 보내지 않는다. */
export type CallPolicy = { method: string; path: string; timeoutMs: number; attemptMs: number; attempts: number; headers?: readonly HeaderRule[] };

type Provider = (method: string, path: string) => string | Promise<string>;
const providers = new Map<string, Provider>();
/** ojak.yaml의 provider에 적은 이름으로 함수를 등록한다. 클라이언트를 만들기 전에 등록해야 한다. */
export const registerHeaderProvider = (name: string, provider: Provider) => { providers.set(name, provider); };

const readSecret = (file: string) => {
  const text = readFileSync(file, 'utf8').replace(/[\r\n]+$/, '');
  if (!text) throw new Error(`The header file is empty: ${file}`);
  return text;
};

/** 네 언어가 같은 값을 만든다. platform/test/header-vectors.tsv로 확인한다. */
const ENCODED: Record<string, RegExp> = { hex: /^(?:[0-9a-fA-F]{2})+$/, base64: /^(?=.)(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/ };

export function signToken(sign: SignRule, account: string, salt: string, nowMillis: number): string {
  // Buffer는 잘못된 글자를 버리고 계속해 빈 키로 서명할 수 있어 먼저 확인한다. 오류에 salt를 넣지 않는다.
  const form = ENCODED[sign.saltEncoding];
  if (form && !form.test(salt)) throw new Error(`The salt is not ${sign.saltEncoding} text`);
  const key = Buffer.from(salt, sign.saltEncoding === 'hex' ? 'hex' : sign.saltEncoding === 'base64' ? 'base64' : 'utf8');
  if (!key.length) throw new Error('The salt is empty');
  const algorithm = sign.algorithm.replace('hmac-', '');
  const issued = Math.floor(nowMillis / 1000);
  if (sign.algorithm.startsWith('jwt-')) {
    const bits = sign.algorithm.slice(-3), url = (text: string) => Buffer.from(text).toString('base64url');
    const sub = account.replace(/["\\\x00-\x1f]/g, (c) => (c === '"' || c === '\\' ? `\\${c}` : `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`));
    const expires = sign.expiresInSeconds > 0 ? `,"exp":${issued + sign.expiresInSeconds}` : '';
    const body = `${url(`{"alg":"HS${bits}","typ":"JWT"}`)}.${url(`{"sub":"${sub}","iat":${issued}${expires}${sign.claims}}`)}`;
    return `${body}.${createHmac(`sha${bits}`, key).update(body).digest('base64url')}`;
  }
  const unit = sign.milliseconds ? 1000 : 1;
  const values: Record<string, string> = { account, issuedAt: String(issued * unit), expiresAt: String((issued + sign.expiresInSeconds) * unit), salt };
  // 한 번만 바꾼다. 계정에 {salt} 같은 글자가 있어도 다시 바꾸지 않는다.
  const fill = (text: string) => text.replace(/\{(account|issuedAt|expiresAt|salt|signature)\}/g, (all, name: string) => values[name] ?? all);
  const hasher = sign.algorithm.startsWith('hmac-') ? createHmac(algorithm, key) : createHash(algorithm);
  values.signature = hasher.update(fill(sign.message)).digest(sign.encoding as 'hex' | 'base64' | 'base64url');
  return fill(sign.token);
}

/** 없는 환경 변수, 파일, 함수가 있으면 서비스를 시작하지 않는다. 값은 오류 메시지에 넣지 않는다. */
function compileHeader(rule: HeaderRule, env: NodeJS.ProcessEnv): { name: string; value: Provider } {
  let value: Provider;
  if (rule.kind === 'value') value = () => rule.source;
  else if (rule.kind === 'env') { const found = required(rule.source, env); value = () => found; }
  else if (rule.kind === 'file') value = () => readSecret(rule.source);
  else if (rule.kind === 'provider') {
    const provider = providers.get(rule.source);
    if (!provider) throw new Error(`The service does not start because no header provider is registered: ${rule.source}`);
    value = provider;
  } else if (rule.kind === 'sign' && rule.sign) {
    const sign = rule.sign, account = sign.account || required(sign.accountEnv, env), fixed = sign.saltFile ? '' : required(sign.saltEnv, env);
    value = () => signToken(sign, account, sign.saltFile ? readSecret(sign.saltFile) : fixed, Date.now());
  } else throw new Error(`Unknown header kind: ${rule.kind}. Update the common package`);
  const check = (text: string) => {
    if (!/^[\t\x20-\x7e]*$/.test(text)) throw new Error(`The value of the header ${rule.name} contains characters that cannot be put into a header`);
    return text;
  };
  const checked: Provider = async (method, path) => check(await value(method, path));
  if (rule.kind === 'provider') return { name: rule.name, value: checked };
  // 시작할 때 한 번 만들어 잘못된 설정을 바로 알린다.
  const first = check(value('', '') as string);
  const again = rule.kind === 'file' || (rule.kind === 'sign' && rule.sign!.perRequest);
  return { name: rule.name, value: again ? checked : () => first };
}
/** 경로의 점처럼 정규식에서 다른 뜻이 있는 문자를 글자 그대로 찾게 한다. */
// 요청 경로는 ASCII가 아닌 글자가 퍼센트로 인코딩되어 있으므로 스펙의 고정 구간도 같은 모양으로 바꾼다.
const literal = (text: string) => text.replace(/[^\x00-\x7f]+/g, encodeURIComponent).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const RETRY = new Set([429, 502, 503, 504]);

// 서비스 키가 다른 곳으로 가지 않게, origin이 다른 redirect는 따라가지 않고 받은 3xx 응답을 그대로 돌려준다.
async function sameOriginFetch(url: URL, init: RequestInit): Promise<Response> {
  if (init.redirect && init.redirect !== 'follow') return fetch(url, init);
  let target = url, request: RequestInit = { ...init, redirect: 'manual' };
  for (let hop = 0; ; hop++) {
    const got = await fetch(target, request);
    const location = [301, 302, 303, 307, 308].includes(got.status) ? got.headers.get('location') : null;
    const next = location ? new URL(location, target) : undefined;
    if (!next || next.origin !== url.origin) return got;
    await got.body?.cancel();
    if (hop >= 10) throw new Error('Stopped after 10 redirects');
    // fetch와 같이, 303과 POST의 301/302는 본문 없는 GET으로 바꾼다.
    const method = request.method ?? 'GET';
    if ((got.status === 303 && method !== 'HEAD') || ([301, 302].includes(got.status) && method === 'POST')) {
      const headers = new Headers(request.headers);
      headers.delete('content-type');
      request = { ...request, method: 'GET', body: undefined, headers };
    }
    target = next;
  }
}

/** 응답이나 연결 오류를 받은 요청. 생성 코드가 오류를 감싸도 remote가 주소를 찾을 수 있게 따로 둔다. 쿼리는 개인정보가 있을 수 있어 뺀다. */
const requests = new WeakMap<object, string>();

/** traceparent를 붙이고, API마다 정한 시간 제한과 재시도로 다른 서비스를 부른다. */
export function policyFetch(base: string, policies: readonly CallPolicy[], env: NodeJS.ProcessEnv = process.env): typeof fetch {
  const root = new URL(base).pathname.replace(/\/$/, '');
  const table = policies.map((p) => ({ ...p, extra: (p.headers ?? []).map((h) => compileHeader(h, env)), match: new RegExp(`^${(root + p.path).split(/\{[^}]+\}/).map(literal).join('[^/]+')}$`) }));
  return async (input, init = {}) => {
    const url = new URL(String(input)), method = init.method ?? 'GET';
    const policy = table.find((p) => p.method === method && p.match.test(url.pathname));
    if (!policy) throw new Error(`This API is not listed in ojak.yaml: ${method} ${url.pathname}`);
    const headers = new Headers(init.headers), deadline = performance.now() + policy.timeoutMs;
    headers.set(TRACE_HEADER, traceparent());
    for (let attempt = 1; ; attempt++) {
      let failure: unknown, response: Response | undefined;
      // 시각이 든 토큰은 다시 보낼 때도 새로 만든다.
      for (const h of policy.extra) headers.set(h.name, await h.value(method, url.pathname));
      try {
        const limit = AbortSignal.timeout(Math.max(1, Math.floor(Math.min(policy.attemptMs, deadline - performance.now()))));
        const got = await sameOriginFetch(url, { ...init, headers, signal: init.signal ? AbortSignal.any([init.signal, limit]) : limit });
        const body = await got.arrayBuffer(); // 본문까지 받아야 끝난 것으로 본다.
        response = new Response([204, 304].includes(got.status) ? null : body, { status: got.status, statusText: got.statusText, headers: got.headers });
      } catch (e) { failure = e; }
      const after = response?.headers.get('retry-after') ?? '';
      const wait = /^\d+$/.test(after) ? Number(after) * 1000 : Math.random() * Math.min(1000, 100 * 2 ** (attempt - 1));
      const again = !init.signal?.aborted && (!response || RETRY.has(response.status)) && attempt < policy.attempts && performance.now() + wait < deadline;
      if (!again) {
        const answer = response ?? failure;
        if (answer && typeof answer === 'object') requests.set(answer, `${method} ${url.origin}${url.pathname}`);
        if (response) return response;
        throw failure;
      }
      await new Promise((done) => setTimeout(done, wait));
    }
  };
}

/** 꼭 있어야 하는 비밀값. 없으면 짐작한 값으로 실행하지 않고 멈춘다. */
export function required(key: string, env: NodeJS.ProcessEnv = process.env): string {
  const value = env[key];
  if (!value) throw new Error(`The service does not start because the environment variable ${key} is missing`);
  return value;
}

/** 주소를 넣는 환경 변수. ojak mock --list가 알려 주는 이름과 같다(lib/names.js의 variableOf). 셸의 변수 이름에 쓸 수 없는 글자는 _로 바꾼다. */
const variableOf = (service: string) => `${service.toUpperCase().replace(/[^A-Z0-9]/g, '_').replace(/^(?=\d)/, '_')}_URL`;
/** 생성된 클라이언트의 Configuration에 넣을 값. 주소는 <서비스>_URL 환경 변수가 우선하고, 서비스 키는 SERVICE_KEY에서 읽는다. */
export function serviceConnection(options: { urls: Record<string, string>; env?: NodeJS.ProcessEnv }) {
  const env = options.env ?? process.env;
  const apiKey = required('SERVICE_KEY', env);
  return (target: string, policies: readonly CallPolicy[]) => {
    const basePath = env[variableOf(target)] ?? options.urls[target];
    if (!basePath) throw new Error(`No address for the ${target} service`);
    return { apiKey, fetchApi: policyFetch(basePath, policies, env), basePath };
  };
}

/** rejected는 다시 보내도 결과가 같다. unavailable은 멱등 요청이면 다시 보내도 된다. protocol은 스펙과 다른 응답이다. */
export class RemoteError extends Error {
  readonly kind: 'rejected' | 'unavailable' | 'protocol';
  readonly status: number;
  readonly code: string;
  /** 메서드와 쿼리를 뺀 주소. 로그에만 쓴다. message에는 내부 주소를 넣지 않는다. */
  readonly request?: string;
  constructor(kind: RemoteError['kind'], status: number, code: string, detail: string, cause?: unknown, request?: string) {
    super(detail, { cause });
    this.name = 'RemoteError';
    this.kind = kind; this.status = status; this.code = code; this.request = request;
  }
}

export async function remote<T>(service: string, call: Promise<T>): Promise<T> {
  try {
    return await call;
  } catch (e) {
    const response = (e as { response?: Response }).response;
    let request = response && requests.get(response);
    for (let at: unknown = e; !request && at && typeof at === 'object'; at = (at as { cause?: unknown }).cause) request = requests.get(at);
    if (response && response.status >= 400 && response.status < 500 && response.status !== 429) {
      const problem = await response.json().catch(() => null) as { code?: unknown; detail?: unknown } | null, text = (value: unknown) => (['string', 'number'].includes(typeof value) ? String(value) : undefined);
      throw new RemoteError('rejected', response.status, text(problem?.code) ?? 'UPSTREAM_REJECTED', text(problem?.detail) ?? `The ${service} service rejected the request.`, e, request);
    }
    if ((response && response.status >= 400) || (e as Error).name === 'FetchError' || (e as Error).name === 'TimeoutError' || (e instanceof TypeError && e.message === 'fetch failed')) {
      throw new RemoteError('unavailable', response?.status ?? 0, 'UPSTREAM_UNAVAILABLE', `The ${service} service did not respond${response ? `: ${response.status}` : '.'}`, e, request);
    }
    throw new RemoteError('protocol', response?.status ?? 0, 'UPSTREAM_ERROR', `Could not read the response of the ${service} service.`, e, request);
  }
}

// OTLP 규격의 JSON으로 모아 보낸다. 추적 서버가 없어도 요청 처리에는 영향이 없다.
const waiting = new Map<string, unknown[]>();
let timer: NodeJS.Timeout | undefined;
const attributes = (values: Record<string, string | number | undefined>) => Object.entries(values).filter(([, v]) => v !== undefined).map(([key, v]) => ({ key, value: typeof v === 'number' ? { intValue: v } : { stringValue: v } }));

function record(service: string, span: unknown) {
  const spans = waiting.get(service) ?? [];
  if (spans.length < 1000) spans.push(span);
  waiting.set(service, spans);
  timer ??= setTimeout(flush, 1000).unref();
}

function flush() {
  timer = undefined;
  const resourceSpans = [...waiting].map(([service, spans]) => ({ resource: { attributes: attributes({ 'service.name': service }) }, scopeSpans: [{ scope: { name: 'gateway' }, spans }] }));
  waiting.clear();
  fetch(process.env.OTLP_ENDPOINT ?? 'http://localhost:4318/v1/traces', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ resourceSpans }), signal: AbortSignal.timeout(3000) })
    .then((r) => r.body?.cancel()).catch(() => undefined);
}
