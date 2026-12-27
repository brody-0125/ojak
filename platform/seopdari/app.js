// 모의 서버와 계약 시험. /rest는 로그인 없이 예시를 답하고, /api는 Keycloak 토큰이 필요하다.
import { randomUUID } from 'node:crypto';
import http from 'node:http';
import { parse } from 'yaml';
import { readExamples, readSchema } from './artifacts.js';
import { answerGraphql } from './graphql.js';
import { channelSchemas, runEventTest } from './event-test.js';
import { checkProto } from './grpc.js';
import { answer, METHODS, pathOf } from './mock.js';
import { operationNames, runTest } from './tester.js';

const MAX_BODY = 5 << 20;
/** 제안을 올리는 CI 계정은 제안의 모의 스펙만 올릴 수 있다. */
const PROPOSERS = ['ojak-ci-propose'];
const PROPOSAL = /-openapi\.([a-z0-9][a-z0-9-]*)$/;
/** 동시에 실행하는 계약 시험의 수 */
const MAX_RUNNING = 4;

/** 모의 호출이나 시험에서 오류가 나거나 오래 걸릴 스펙은 등록할 때 거절한다. */
function problemOf(spec) {
  let text;
  try { text = JSON.stringify(spec); } catch { return 'the spec refers to itself'; }
  if (text.includes('\\u0000')) return 'the spec contains a NUL character';
  const { title, version } = spec?.info ?? {};
  if (typeof title !== 'string' || typeof version !== 'string' || !spec.paths || typeof spec.paths !== 'object') return 'the spec needs info.title, info.version and paths';
  if (version.includes(':')) return 'info.version cannot contain ":"';
  for (const [path, item] of Object.entries(spec.paths)) {
    if (path.includes('}{') || path.split('/').some((part) => part.split('{').length > 3)) return `${path}: put at most two parameters in one segment, with text between them`;
    for (const method of METHODS) {
      if (item?.[method] && !Object.keys(item[method].responses ?? {}).some((s) => /^2\d\d$/.test(s))) return `${method.toUpperCase()} ${path} has no 2xx response`;
    }
  }
  return undefined;
}

const validHeaders = (value) => value && typeof value === 'object' && !Array.isArray(value)
  && Object.values(value).every((list) => Array.isArray(list) && list.every((h) => typeof h?.name === 'string' && typeof h.values === 'string'));
const validValues = (value) => value && typeof value === 'object' && !Array.isArray(value) && Object.values(value).every((v) => typeof v === 'string');

const fail = (status, title) => Object.assign(new Error(title), { status });

async function body(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    if ((size += chunk.length) > MAX_BODY) throw fail(413, 'the request is too large');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString();
}

export function createApp({ store, verify, origins, kafka, onArtifact = () => {} }) {
  let running = 0;
  const send = (res, status, type, text) => res.writeHead(status, type ? { 'content-type': type } : {}).end(text);
  const json = (res, status, value) => send(res, status, 'application/json;charset=UTF-8', JSON.stringify(value));
  const number = (value, fallback, max) => Math.min(Math.max(Number.parseInt(value ?? '', 10) || fallback, 0), max);

  async function mock(req, res, url) {
    const [, title, version, ...rest] = url.pathname.split('/').slice(1).map(decodeURIComponent);
    const found = title && version && await store.mock(title, version);
    if (!found) return send(res, 404, 'text/plain;charset=UTF-8', `The service ${title} with version ${version} does not exist!`);
    const sent = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method) ? await body(req) : '';
    const out = answer(found.spec, req.method.toLowerCase(), pathOf(rest), url.searchParams, req.headers, sent);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (out.asked) res.setHeader('Preference-Applied', `code=${out.status}`);
    send(res, out.status, out.type, out.body);
  }

  async function register(req, res, name, who) {
    if (!who.roles.includes('manager')) throw fail(403, 'not permitted');
    let spec;
    try { spec = parse(await body(req)); } catch (e) { throw e.status ? e : fail(400, 'the spec is not valid YAML or JSON'); }
    const problem = problemOf(spec);
    if (problem) throw fail(400, problem);
    const { title, version } = spec.info;
    const proposer = PROPOSERS.includes(who.client), proposal = name.match(PROPOSAL)?.[1];
    if (proposer && !(proposal && version.endsWith(`-${proposal}`))) throw fail(403, 'this account can register only the mock specs of proposals');
    if (!await store.saveMock({ name, title, version, spec }, !proposer)) throw fail(403, 'another mock spec has this title and version');
    json(res, 200, { id: `${title}:${version}` });
  }

  async function start(req, res, who) {
    let input;
    try { input = JSON.parse(await body(req)); } catch (e) { throw e.status ? e : fail(400, 'the request is not JSON'); }
    const { serviceId, testEndpoint, filteredOperations, operationsHeaders = {}, parameterValues = {}, timeout } = input ?? {};
    if (!validHeaders(operationsHeaders)) throw fail(400, 'operationsHeaders must list headers with a name and values for each operation');
    if (!validValues(parameterValues)) throw fail(400, 'parameterValues must give a text for each parameter name');
    if (input.runnerType === 'ASYNC_API_SCHEMA') return startEventTest(res, who, input);
    const split = String(serviceId).lastIndexOf(':');
    const found = await store.mock(String(serviceId).slice(0, split), String(serviceId).slice(split + 1));
    if (!found) throw fail(404, 'the mock server does not have this API');
    if (!/^https?:\/\//.test(testEndpoint ?? '')) throw fail(400, 'testEndpoint must be an http or https address');
    // 주소에 넣은 비밀번호와 query는 시험 기록에 남으므로 받지 않는다.
    const address = URL.canParse(testEndpoint) ? new URL(testEndpoint) : undefined;
    if (!address || address.username || address.password || address.search || address.hash) throw fail(400, 'testEndpoint cannot have a user, a password, a query or a fragment');
    const operations = filteredOperations;
    // 빈 목록을 전체로 읽으면 데이터를 바꾸는 API까지 부르게 된다.
    if (operations !== undefined && !(Array.isArray(operations) && operations.length)) throw fail(400, 'filteredOperations must name at least one operation');
    if (operations?.some((n) => !operationNames(found.spec).some((o) => o.name === n))) throw fail(400, 'there is no such operation');
    const headers = Object.fromEntries(Object.entries(operationsHeaders).map(([operation, list]) => [operation, Object.fromEntries(list.map((h) => [h.name, h.values]))]));
    // 헤더에는 서비스 키와 토큰이, 값에는 회원 번호가 있을 수 있어 저장하지 않고 이 시험에만 쓴다.
    await run(res, who, found.id, testEndpoint, () => runTest(found.spec, { endpoint: testEndpoint, operations, headers, values: parameterValues, timeout: Number(timeout) || undefined }));
  }

  /** 이벤트 계약 시험. 주소는 kafka://브로커/토픽이고, 이 서버가 쓰는 브로커와 스펙에 적힌 토픽만 읽는다. */
  async function startEventTest(res, who, { serviceId, testEndpoint, timeout }) {
    const split = String(serviceId).lastIndexOf(':');
    const found = await store.artifact(String(serviceId).slice(0, split), String(serviceId).slice(split + 1));
    if (found?.type !== 'event') throw fail(404, 'the mock server does not have this API');
    if (!kafka?.brokers) throw fail(400, 'the mock server has no Kafka broker');
    const [, broker, topic] = String(testEndpoint ?? '').match(/^kafka:\/\/([\w.-]+:\d+)\/([\w.-]+)$/) ?? [];
    if (!kafka.brokers.split(',').includes(broker)) throw fail(400, `testEndpoint must be kafka://${kafka.brokers.split(',')[0]}/<topic>`);
    if (!channelSchemas(found.content, topic).length) throw fail(400, 'the spec has no channel with this topic');
    await run(res, who, found.id, testEndpoint, () => runEventTest(kafka, found.content, topic, { timeout: Number(timeout) || undefined }));
  }

  /** 시험 기록을 만들고 바로 답한 뒤 시험한다. */
  async function run(res, who, id, endpoint, test) {
    if (running >= MAX_RUNNING) throw fail(429, 'too many tests are running. Try again later');
    running++;
    const started = await store.startTest(randomUUID(), id, endpoint, who.user).catch((e) => { running--; throw e; });
    json(res, 201, started);
    test()
      .catch(() => ({ success: false, testCaseResults: [] }))
      .then((result) => store.finishTest(started.id, result))
      .finally(() => { running--; })
      .catch((e) => console.error(`Could not save the test ${started.id}: ${e.message}`));
  }

  /** gRPC, GraphQL, 이벤트의 스키마와 예시를 올린다. */
  async function upload(req, res, url, who) {
    if (!who.roles.includes('manager') || PROPOSERS.includes(who.client)) throw fail(403, 'not permitted');
    const raw = await body(req);
    let file;
    try { file = (await new Response(raw, { headers: { 'content-type': req.headers['content-type'] ?? '' } }).formData()).get('file'); } catch { /* 아래에서 거절한다. */ }
    if (!file?.text) throw fail(400, 'send the artifact as the file field of multipart/form-data');
    const text = await file.text();
    if (text.includes('\u0000')) throw fail(400, 'the artifact contains a NUL character');
    let found;
    try { found = url.searchParams.get('mainArtifact') === 'false' ? readExamples(text) : readSchema(text); } catch (e) { throw fail(400, e.message); }
    if (found.type === 'grpc') {
      try { await checkProto(found, await store.artifacts('grpc')); } catch (e) { throw fail(400, e.message); }
    }
    if (found.examples) {
      if (!await store.saveExamples(found)) throw fail(404, 'upload the schema of this API first');
    } else await store.saveArtifact(found);
    await onArtifact(found);
    send(res, 201, 'text/plain;charset=UTF-8', `${found.title}:${found.version}`);
  }

  async function remove(res, id, who) {
    if (!who.roles.includes('manager') || PROPOSERS.includes(who.client)) throw fail(403, 'not permitted');
    const type = await store.deleteArtifact(id);
    if (!type) throw fail(404, 'there is no such artifact');
    await onArtifact({ type });
    send(res, 204);
  }

  async function graphqlMock(req, res, url) {
    const [, title, version] = url.pathname.split('/').slice(1).map((part) => decodeURIComponent(part));
    const found = title && version && await store.artifact(title.replaceAll('+', ' '), version);
    if (found?.type !== 'graphql') return send(res, 404, 'text/plain;charset=UTF-8', `The service ${title} with version ${version} does not exist!`);
    let input;
    try { input = req.method === 'GET' ? { query: url.searchParams.get('query'), operationName: url.searchParams.get('operationName'), variables: JSON.parse(url.searchParams.get('variables') ?? 'null') } : JSON.parse(await body(req)); } catch (e) { if (e.status) throw e; }
    const out = answerGraphql(found, input);
    send(res, out.status, out.type, out.body);
  }

  async function api(req, res, url, who) {
    const path = url.pathname.slice('/api'.length);
    let match;
    if (req.method === 'PUT' && (match = path.match(/^\/mocks\/([\w.-]+)$/))) return register(req, res, match[1], who);
    if (req.method === 'POST' && path === '/artifact/upload') return upload(req, res, url, who);
    if (req.method === 'DELETE' && (match = path.match(/^\/artifact\/([^/]+)$/))) return remove(res, decodeURIComponent(match[1]), who);
    if (!who.roles.includes('user')) throw fail(403, 'not permitted');
    if (req.method === 'POST' && path === '/tests') return start(req, res, who);
    if (req.method === 'GET' && path === '/services') return json(res, 200, await store.services(number(url.searchParams.get('size'), 20, 1000)));
    if (req.method === 'GET' && (match = path.match(/^\/tests\/service\/([^/]+)$/))) {
      return json(res, 200, await store.tests(decodeURIComponent(match[1]), number(url.searchParams.get('page'), 0, 1000), number(url.searchParams.get('size'), 20, 100)));
    }
    if (req.method === 'GET' && (match = path.match(/^\/tests\/([0-9a-f-]{36})$/))) {
      const found = await store.test(match[1]);
      if (found) return json(res, 200, found);
    }
    throw fail(404, 'not found');
  }

  async function handle(req, res) {
    // "//"로 시작하는 경로를 host로 읽지 않게 앞에 주소를 붙인다.
    const url = new URL(`http://localhost${req.url}`);
    if (url.pathname === '/-/info') return json(res, 200, { server: 'seopdari' });
    if (url.pathname === '/-/live') return send(res, 200);
    if (url.pathname === '/-/ready') return store.ping().then(() => send(res, 200), () => { throw fail(503, 'the database is not ready'); });
    const { origin } = req.headers, rest = url.pathname.startsWith('/rest/'), graphql = url.pathname.startsWith('/graphql/');
    if (origin) {
      res.setHeader('Vary', 'Origin');
      if (origins.includes(origin)) {
        res.setHeader('Access-Control-Allow-Origin', origin);
        if (req.method === 'OPTIONS' && req.headers['access-control-request-method']) {
          res.writeHead(204, { 'Access-Control-Allow-Methods': 'GET, HEAD, POST, PUT, PATCH, DELETE', 'Access-Control-Allow-Headers': req.headers['access-control-request-headers'] ?? '', 'Access-Control-Max-Age': '600' });
          return res.end();
        }
      }
    }
    if (rest) return mock(req, res, url);
    if (graphql && (req.method === 'GET' || req.method === 'POST')) return graphqlMock(req, res, url);
    if (!url.pathname.startsWith('/api/')) throw fail(403, 'this path is not open');
    const who = await verify(req.headers.authorization);
    if (who.status) {
      if (who.status === 401) res.setHeader('WWW-Authenticate', 'Bearer');
      throw fail(who.status, who.title);
    }
    return api(req, res, url, who);
  }

  const server = http.createServer((req, res) => {
    const started = Date.now();
    res.on('finish', () => console.log(JSON.stringify({ method: req.method, path: req.url.split('?')[0], status: res.statusCode, ms: Date.now() - started })));
    handle(req, res).catch((e) => {
      const status = e.status ?? (e instanceof URIError ? 400 : 500);
      if (status === 500) console.error(e.message);
      if (!res.headersSent) send(res, status, 'application/problem+json; charset=utf-8', JSON.stringify({ status, title: status === 500 ? 'internal error' : e.message }));
    });
  });
  server.busy = () => running; // 응답한 뒤에도 계속되는 계약 시험의 수
  return server;
}
