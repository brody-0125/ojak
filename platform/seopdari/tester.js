// 실행 중인 서비스에 예시 요청을 보내고, 상태 코드, content type, 본문이 스펙과 맞는지 본다.
import { Worker } from 'node:worker_threads';
import { example, mainResponse, METHODS } from './mock.js';

const TIMEOUT = 10_000;
const MAX_BODY = 5 << 20;

const VALIDATE_TIMEOUT = 2000;
const WORKER = new URL('./validate-worker.js', import.meta.url);

export function validate(doc, schema, body) {
  return new Promise((done) => {
    const worker = new Worker(WORKER, { workerData: { openapi: doc.openapi, components: doc.components, schema, body } });
    const finish = (found) => { clearTimeout(timer); worker.terminate(); done(found); };
    const timer = setTimeout(() => finish(['Checking the response against the schema took too long']), VALIDATE_TIMEOUT);
    worker.once('message', finish).once('error', () => finish(['The response could not be checked']));
  });
}

const pointed = (doc, node) => (node?.$ref?.startsWith('#/') ? pointed(doc, node.$ref.slice(2).split('/').reduce((at, key) => at?.[key.replaceAll('~1', '/').replaceAll('~0', '~')], doc)) : node);
const isMap = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
/** 파일 필드는 파일로, 객체는 JSON으로 넣는다. */
function multipart(doc, schema, value) {
  const form = new FormData(), { properties = {} } = pointed(doc, schema) ?? {};
  for (const [name, v] of Object.entries(value)) {
    const field = pointed(doc, properties[name]), one = field?.type === 'array' ? pointed(doc, field.items) : field;
    const file = ['binary', 'byte'].includes(one?.format) || one?.contentMediaType !== undefined;
    for (const each of [v].flat()) {
      if (file) form.append(name, new Blob([String(each)], { type: one.contentMediaType ?? 'application/octet-stream' }), `${name}.bin`);
      else form.append(name, isMap(each) ? new Blob([JSON.stringify(each)], { type: 'application/json' }) : String(each));
    }
  }
  return form;
}
/** 본문을 적힌 형식으로 바꾼다. */
function encoded(type, value, doc, schema) {
  if (/^multipart\/form-data/i.test(type) && isMap(value)) return multipart(doc, schema, value);
  const form = /^application\/x-www-form-urlencoded/i.test(type) && value !== null && typeof value === 'object';
  if (form) return new URLSearchParams(Object.entries(value).flatMap(([name, v]) => [v].flat().map((one) => [name, typeof one === 'object' ? JSON.stringify(one) : String(one)]))).toString();
  return typeof value === 'string' && !type.includes('json') ? value : JSON.stringify(value);
}

const SEPARATORS = { spaceDelimited: ' ', pipeDelimited: '|' };
/** 스펙의 예시로 만든 요청. values에 이름이 있는 파라미터는 그 값을 넣는다. */
function request(doc, path, method, op, endpoint, { headers: extra, values }) {
  let filled = path;
  const query = new URLSearchParams(), headers = {};
  for (const p of op.parameters ?? []) {
    const value = Object.hasOwn(values, p.name) ? values[p.name] : example(p);
    if (value === undefined) continue;
    if (p.in === 'path') filled = filled.replaceAll(`{${p.name}}`, encodeURIComponent(value));
    else if (p.in === 'query' && Array.isArray(value)) (p.explode ?? (p.style ?? 'form') === 'form') ? value.forEach((v) => query.append(p.name, v)) : query.append(p.name, value.join(SEPARATORS[p.style] ?? ','));
    else if (p.in === 'query' && value !== null && typeof value === 'object') for (const [key, v] of Object.entries(value)) query.append(p.style === 'deepObject' ? `${p.name}[${key}]` : key, v);
    else if (p.in === 'query') query.append(p.name, value);
    else if (p.in === 'header') headers[p.name] = String(value);
  }
  // 여러 형식을 받는 API에는 JSON으로 보낸다.
  const bodies = Object.entries(op.requestBody?.content ?? {}), [type, content] = bodies.find(([name]) => /json/i.test(name)) ?? bodies[0] ?? [];
  const body = content ? encoded(type, example(content), doc, content.schema) : undefined;
  // multipart의 content-type에는 경계 문자열이 있어야 하고, 그 값은 fetch가 정한다.
  if (content && !(body instanceof FormData)) headers['content-type'] = type;
  Object.assign(headers, extra);
  const url = `${endpoint.replace(/\/$/, '')}${filled}${query.size ? `?${query}` : ''}`;
  return { url, init: { method: method.toUpperCase(), headers, body, redirect: 'manual' } };
}

async function read(response) {
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body ?? []) {
    if ((size += chunk.length) > MAX_BODY) throw new Error('The response is larger than 5 MB');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString();
}

/** 문제의 목록. 비어 있으면 통과다. */
async function problems(doc, path, method, op, endpoint, given, timeout) {
  let response, text;
  try {
    const { url, init } = request(doc, path, method, op, endpoint, given);
    response = await fetch(url, { ...init, signal: AbortSignal.timeout(timeout) });
    text = await read(response);
  } catch (e) {
    // 오류 글에 보낸 헤더의 값이 섞이지 않게 정해진 말만 남긴다.
    return [e.name === 'TimeoutError' ? 'Read timed out' : `Could not get a response (${e.cause?.code ?? 'request failed'})`];
  }
  // 성공 응답을 여럿 적었으면 그 가운데 어느 것으로 답해도 맞다.
  const accepted = Object.keys(op.responses).filter((s) => /^2(\d\d|xx)$/i.test(s));
  const matched = accepted.find((s) => Number(s) === response.status) ?? accepted.find((s) => /^2xx$/i.test(s) && response.ok);
  const main = mainResponse(op.responses), expected = accepted.length ? accepted : [main.status];
  if (!matched && (accepted.length || response.status !== main.status)) return [`Response HttpStatus does not match expected one. Expecting ${expected.join(' or ')} but got ${response.status}`];
  const declared = (matched ? op.responses[matched] : main.response).content ?? {};
  if (!Object.keys(declared).length) return [];
  const type = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() ?? null;
  const content = Object.entries(declared).find(([name]) => name.split(';')[0].trim().toLowerCase() === type)?.[1];
  if (!content) return [`Response Content-Type does not match expected one. Expecting ${Object.keys(declared).join(' or ')} but got ${type}`];
  if (!content.schema || !type.includes('json')) return [];
  if (!text) return ['The response body is empty'];
  let body;
  try { body = JSON.parse(text); } catch { return ['The response body is not valid JSON']; }
  return validate(doc, content.schema, body);
}

export const operationNames = (doc) => Object.entries(doc.paths).flatMap(([path, item]) => METHODS.filter((m) => item[m]).map((method) => ({ name: `${method.toUpperCase()} ${path}`, path, method, op: item[method] })));

/** 고른 API를 차례로 시험한다. headers는 API 이름마다 보낼 헤더, values는 파라미터 이름마다 보낼 값이고, 결과에는 남기지 않는다. */
export async function runTest(doc, { endpoint, operations, headers = {}, values = {}, timeout = TIMEOUT }) {
  const cases = [];
  for (const { name, path, method, op } of operationNames(doc).filter((o) => !operations || operations.includes(o.name))) {
    const found = await problems(doc, path, method, op, endpoint, { headers: headers[name], values }, Math.min(timeout, TIMEOUT));
    cases.push({ operationName: name, success: !found.length, testStepResults: (found.length ? found : ['']).map((m) => ({ success: !found.length, message: m })) });
  }
  return { success: cases.length > 0 && cases.every((c) => c.success), testCaseResults: cases };
}
