import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stripTypeScriptTypes } from 'node:module';
import { parse } from 'yaml';
import { readOpenapi } from '../lib/overlay.js';
import { LANGUAGES } from '../lib/languages/index.js';
import { callPolicies, deployGate } from '../lib/policy.js';
import { log, policyFetch, registerHeaderProvider, remote, RemoteError, signToken } from '../runtime/node/index.ts';

const shared = { defaults: { timeoutMs: 3000, attemptMs: 1000, attempts: 2 }, limits: { timeoutMs: 10000, attempts: 3 } };
const doc = { paths: {
  '/items/{id}': { get: { operationId: 'getItem' }, patch: { operationId: 'updateItem' } },
  '/items/recent': { get: { operationId: 'recentItems' } },
  '/items': { post: { operationId: 'createItem', parameters: [{ name: 'Idempotency-Key', in: 'header', required: true }], 'x-client-policy': { timeoutMs: 8000, attemptMs: 4000 } } },
  '/items/search': { post: { operationId: 'searchItems', 'x-client-policy': { idempotent: true } } },
} };
const ops = ['getItem', 'updateItem', 'recentItems', 'createItem', 'searchItems'];
const rows = (own) => Object.fromEntries(callPolicies('store', doc, ops, own, shared).map((r) => [`${r.method} ${r.path}`, [r.timeoutMs, r.attemptMs, r.attempts]]));

test('공통값, 스펙의 힌트, ojak.yaml의 예외 순으로 덮어쓴다', () => {
  assert.deepEqual(rows({ getItem: { attempts: 3 }, createItem: { attemptMs: 2000 } }), {
    'GET /items/{id}': [3000, 1000, 3], 'PATCH /items/{id}': [3000, 1000, 1], 'GET /items/recent': [3000, 1000, 2],
    'POST /items': [8000, 2000, 2], 'POST /items/search': [3000, 1000, 2],
  });
  const paths = callPolicies('store', doc, ops, {}, shared).map((r) => r.path);
  assert.ok(paths.indexOf('/items/recent') < paths.indexOf('/items/{id}'));
});

// Use real Parameter Objects and reference targets; method hints still take precedence.
const key = (required, name = 'Idempotency-Key', location = 'header') => ({ name, in: location, required, schema: { type: 'string' } });
const ref = (name) => ({ $ref: '#/components/parameters/' + name });
function retryDoc(pathParameters, operationParameters, hint, method = 'post') {
  const operation = { operationId: 'create', parameters: operationParameters, responses: { 201: { description: 'Created' } },
    ...(hint === undefined ? {} : { 'x-client-policy': { idempotent: hint } }) };
  return { openapi: '3.1.1', info: { title: 'Fixture', version: '1' }, paths: { '/things': { parameters: pathParameters, [method]: operation } },
    components: { parameters: { Required: key(true), Optional: key(false) } } };
}
const attempts = (doc, own = {}) => callPolicies('fixture', doc, ['create'], own, shared)[0].attempts;
for (const [label, inherited, own, expected, hint, method] of [
  ['inherited required', [key(true)], [], 2],
  ['optional override', [key(true)], [key(false)], 1],
  ['reference override', [ref('Required')], [ref('Optional')], 1],
  ['required override', [key(false)], [key(true)], 2],
  ['optional only', [], [key(false)], 1],
  ['query only', [], [key(true, 'Idempotency-Key', 'query')], 1],
  ['header and same-named query', [key(true)], [key(false, 'Idempotency-Key', 'query')], 2],
  ['lowercase required header', [], [key(true, 'idempotency-key')], 2],
  ['conflicting header casing', [key(true)], [key(false, 'idempotency-key')], 1],
  ['conflicting header casing and explicit opt-in', [key(true)], [key(false, 'idempotency-key')], 2, true],
  ['explicit opt-out', [key(true)], [], 1, false],
  ['explicit opt-in', [], [], 2, true],
  ['GET remains repeatable', [], [], 2, undefined, 'get'],
]) test('retry policy: ' + label, () => {
  assert.equal(attempts(retryDoc(inherited, own, hint, method)), expected);
});
test('consumer attempt override rejects a non-repeatable operation', () => {
  assert.throws(() => attempts(retryDoc([key(true)], [key(false)]), { create: { attempts: 3 } }), /could be processed twice/);
});

function overlaidRetryDoc(hint) {
  const spec = retryDoc([], []);
  spec.paths['/things'].get = { operationId: 'read', responses: { 200: { description: 'OK' } } };
  const overlaid = JSON.stringify({
    overlay: '1.0.0', info: { title: 'Retry hints', version: '1' }, extends: './fixture.yaml',
    actions: [{ target: "$.paths['/things'].post", update: { 'x-client-policy': { idempotent: hint } } }],
  });
  return parse(readOpenapi('.', 'fixture.yaml', { source: JSON.stringify(spec), overlaid }).content);
}

for (const hint of ['false', 'true', 1, 0, {}, [], null]) {
  test('reject non-boolean idempotency hint: ' + JSON.stringify(hint), () => {
    const doc = overlaidRetryDoc(hint);
    const error = /create.*fixture.*x-client-policy[.]idempotent.*boolean/;
    assert.throws(() => attempts(doc), error);
    assert.throws(() => attempts(doc, { create: { attempts: 3 } }), error);
    assert.equal(callPolicies('fixture', doc, ['read'], {}, shared)[0].attempts, 2);
  });
}

test('boolean overlay hints control retries on an unkeyed POST', async () => {
  let calls = 0;
  const server = createServer((req, res) => res.writeHead(++calls === 1 ? 503 : 201).end()).listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => server.once('listening', resolve).once('error', reject));
  try {
    const base = 'http://127.0.0.1:' + server.address().port;
    for (const hint of [false, true]) {
      calls = 0;
      const rows = callPolicies('fixture', overlaidRetryDoc(hint), ['create'], {}, shared);
      const { text } = LANGUAGES.typescript.policyFile({ places: {}, config: {} }, 'out', 'fixture', rows);
      const { callPolicies: emitted } = await import('data:text/javascript,' + encodeURIComponent(stripTypeScriptTypes(text)));
      const response = await policyFetch(base, emitted)(base + '/things', { method: 'POST' });
      assert.equal(response.status, hint ? 201 : 503);
      assert.equal(calls, hint ? 2 : 1);
    }
  } finally {
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
  }
});

test('effective parameter policy reaches generated clients and local runtime, without changing sibling operations', async () => {
  const doc = retryDoc([key(true)], [key(false)]);
  doc.paths['/things'].patch = { operationId: 'update', responses: { 200: { description: 'OK' } } };
  const rows = callPolicies('fixture', doc, ['create', 'update'], {}, shared);
  assert.deepEqual(rows.map(({ method, attempts }) => [method, attempts]), [['POST', 1], ['PATCH', 2]]);
  const p = { places: {}, config: { package: 'fixture' } };
  for (const language of ['java', 'kotlin']) {
    const { text } = LANGUAGES[language].policyFile(p, 'out', 'fixture', rows);
    assert.match(text, /CallPolicy\("POST", "\/things", 3000, 1000, 1\)/);
    assert.match(text, /CallPolicy\("PATCH", "\/things", 3000, 1000, 2\)/);
  }
  const go = LANGUAGES.go.policyFile(p, 'out', 'fixture', rows).text;
  assert.match(go, /Method: "POST", Path: "\/things", TimeoutMs: 3000, AttemptMs: 1000, Attempts: 1/);
  assert.match(go, /Method: "PATCH", Path: "\/things", TimeoutMs: 3000, AttemptMs: 1000, Attempts: 2/);
  const rust = LANGUAGES.rust.policyFile(p, 'out', 'fixture', rows).text;
  assert.match(rust, /method: "POST", path: "\/things", timeout_ms: 3000, attempt_ms: 1000, attempts: 1/);
  assert.match(rust, /method: "PATCH", path: "\/things", timeout_ms: 3000, attempt_ms: 1000, attempts: 2/);
  const { text } = LANGUAGES.typescript.policyFile(p, 'out', 'fixture', rows);
  const { callPolicies: emitted } = await import('data:text/javascript,' + encodeURIComponent(stripTypeScriptTypes(text)));
  assert.deepEqual(emitted, rows);
  const calls = {};
  const server = createServer((req, res) => {
    const count = calls[req.method] = (calls[req.method] ?? 0) + 1;
    res.writeHead(count === 1 ? 503 : 200).end();
  }).listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => server.once('listening', resolve).once('error', reject));
  try {
    const base = 'http://127.0.0.1:' + server.address().port, call = policyFetch(base, emitted);
    assert.equal((await call(base + '/things', { method: 'POST' })).status, 503);
    assert.equal((await call(base + '/things', { method: 'PATCH', headers: { 'Idempotency-Key': 'fixture' } })).status, 200);
    assert.deepEqual(calls, { POST: 1, PATCH: 2 });
  } finally {
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
  }
});

test('잘못된 예외는 코드를 만들지 않고 멈춘다', () => {
  assert.throws(() => rows({ getItem: { attempts: 4 } }), /platform limit of 3/);
  assert.throws(() => rows({ getItem: { attemptMs: 5000 } }), /total limit/);
  assert.throws(() => rows({ updateItem: { attempts: 2 } }), /could be processed twice/);
  assert.throws(() => rows({ getItem: { retries: 2 } }), /unknown value/);
  assert.throws(() => rows({ gone: { attempts: 2 } }), /APIs that are not used/);
});

test('policy.yaml에 없는 환경은 통과시키지 않고 쓸 수 있는 이름을 알린다', () => {
  const gates = { staging: 'report', prod: 'block' };
  assert.equal(deployGate('prod', gates), 'block');
  assert.throws(() => deployGate('prdo', gates), /No such environment: prdo\. Available environments: staging, prod/);
  assert.throws(() => deployGate('constructor', gates), /No such environment/);
  assert.throws(() => deployGate('prod', { prod: 'blcok' }), /report or block/);
});

// Go, Java, Rust 공통 코드에도 같은 상황의 시험이 있다.
test('Node 공통 코드가 시간 제한과 재시도를 지킨다', async () => {
  const calls = {}, bodies = new Set();
  const server = createServer(async (req, res) => {
    let body = ''; for await (const part of req) body += part;
    bodies.add(body);
    const name = req.url.split('/').pop(), first = (calls[name] = (calls[name] ?? 0) + 1) === 1;
    const send = (status, headers) => { res.writeHead(status, headers); res.end(); };
    if (name === 'patch' || (name === 'once' && first)) return send(503);
    if (name === 'bug') return send(500);
    if (name === 'missing') return send(404);
    if (name === 'wait' && first) return send(503, { 'retry-after': '60' });
    if (name === 'huge' && first) return send(503, { 'retry-after': '99999999999999999999' });
    if (name === 'negative' && first) return send(503, { 'retry-after': '-5' });
    if (name === 'reset' && first) return req.socket.destroy();
    if (name === 'slow') return setTimeout(() => send(200), 2000);
    if (name === 'body' && first) { res.writeHead(200); res.write('앞'); return setTimeout(() => res.end(), 2000); }
    send(200);
  }).listen(0);
  await new Promise((r) => server.once('listening', r));
  const base = `http://localhost:${server.address().port}/api/v1`;
  const call = policyFetch(base, [{ method: 'PUT', path: '/items/{id}', timeoutMs: 5000, attemptMs: 500, attempts: 2 }, { method: 'PATCH', path: '/items/{id}', timeoutMs: 5000, attemptMs: 500, attempts: 1 }]);
  const send = (method, path) => call(base + path, { method, body: '같은 본문' }).then((r) => r.status, () => 0);
  for (const [method, name, status, times] of [
    ['PUT', 'once', 200, 2], ['PUT', 'reset', 200, 2], ['PUT', 'body', 200, 2], ['PUT', 'missing', 404, 1], ['PUT', 'bug', 500, 1],
    ['PUT', 'wait', 503, 1], ['PUT', 'huge', 503, 1], ['PUT', 'negative', 200, 2], ['PUT', 'slow', 0, 2], ['PATCH', 'patch', 503, 1],
  ]) assert.deepEqual([name, await send(method, `/items/${name}`), calls[name]], [name, status, times]);
  assert.equal(bodies.size, 1);
  await assert.rejects(call(`${base}/unknown/1`), /not listed in ojak\.yaml/);
  server.closeAllConnections(); server.close();
});

test('a fixed segment with non-ASCII characters matches the encoded request path', async () => {
  const real = globalThis.fetch;
  globalThis.fetch = async () => new Response('ok');
  try {
    const call = policyFetch('http://inventory.test', [{ method: 'GET', path: '/주문/{id}', timeoutMs: 1000, attemptMs: 500, attempts: 1 }]);
    assert.equal((await call('http://inventory.test/주문/1')).status, 200);
  } finally {
    globalThis.fetch = real;
  }
});

test('a redirect to another origin is not followed, so the service key stays in the same origin', async () => {
  const leaked = [];
  const other = createServer((req, res) => { leaked.push(req.headers); res.end(); }).listen(0);
  await new Promise((r) => other.once('listening', r));
  const server = createServer((req, res) => {
    if (req.url === '/away') res.writeHead(302, { location: `http://localhost:${other.address().port}/away` });
    else if (req.url === '/here') res.writeHead(303, { location: '/there' });
    res.end(`${req.method} ${req.headers['x-service-key']}`);
  }).listen(0);
  await new Promise((r) => server.once('listening', r));
  const base = `http://localhost:${server.address().port}`;
  const call = policyFetch(base, [{ method: 'POST', path: '/{case}', timeoutMs: 2000, attemptMs: 1000, attempts: 1 }]);
  const post = (path) => call(base + path, { method: 'POST', body: '{}', headers: { 'x-service-key': 'temp-order-key' } });
  assert.equal((await post('/away')).status, 302);
  assert.equal(await (await post('/here')).text(), 'GET temp-order-key');
  assert.equal(leaked.length, 0);
  server.closeAllConnections(); server.close(); other.closeAllConnections(); other.close();
});

test('따라가지 않은 redirect는 거절이 아니라 스펙과 다른 응답으로 알린다', async () => {
  const kindOf = (status) => remote('store', Promise.reject(Object.assign(new Error('x'), { response: new Response(status === 302 ? null : '{}', { status }) }))).catch((e) => [e instanceof RemoteError, e.kind, e.status]);
  assert.deepEqual(await Promise.all([302, 404, 503].map(kindOf)), [[true, 'protocol', 302], [true, 'rejected', 404], [true, 'unavailable', 503]]);
});

test('호출이 실패하면 로그에 부른 주소와 원인이 남고, 메시지와 로그에 쿼리와 내부 주소가 섞이지 않는다', async () => {
  const server = createServer((req, res) => { if (req.url.startsWith('/busy')) res.writeHead(503).end(); else if (req.url.startsWith('/none')) res.writeHead(404).end(); else res.end('{}'); });
  await new Promise((done) => server.listen(0, done));
  const base = `http://localhost:${server.address().port}`, call = policyFetch(base, ['busy', 'none', 'odd', 'gone'].map((name) => ({ method: 'GET', path: `/${name}`, timeoutMs: 500, attemptMs: 500, attempts: 1 })));
  // 생성 코드처럼 응답과 연결 오류를 감싼다.
  const failed = async (name) => remote('store', call(`${base}/${name}?phone=010`).then((response) => { if (!response.ok) throw Object.assign(new Error('x'), { response }); return undefined.map; }, (cause) => { throw Object.assign(new Error('wrapped', { cause }), { name: 'FetchError' }); })).catch((e) => e);
  const logged = (error) => { const { log: write } = console, lines = []; console.log = (line) => lines.push(line); try { log('error', 'x', { error }); } finally { console.log = write; } return JSON.parse(lines[0]).error; };
  const [busy, none, odd] = await Promise.all(['busy', 'none', 'odd'].map(failed));
  server.closeAllConnections(); await new Promise((done) => server.close(done));
  const gone = await failed('gone');
  assert.deepEqual([busy, none, odd, gone].map((e) => [e.kind, e.status, e.message]), [['unavailable', 503, 'The store service did not respond: 503'], ['rejected', 404, 'The store service rejected the request.'], ['protocol', 0, 'Could not read the response of the store service.'], ['unavailable', 0, 'The store service did not respond.']]);
  assert.match(logged(busy), new RegExp(`^RemoteError: .*[^]*\\nRequest: GET ${base}/busy returned 503\\n`));
  assert.match(logged(none), new RegExp(`\\nRequest: GET ${base}/none returned 404\\n`));
  assert.match(logged(odd), /\nCaused by: TypeError: Cannot read properties of undefined/);
  assert.match(logged(gone), new RegExp(`\\nRequest: GET ${base}/gone\\nCaused by: FetchError: wrapped\\nCaused by: TypeError: fetch failed\\nCaused by: .+`));
  for (const e of [busy, none, odd, gone]) assert.ok(!logged(e).includes('phone=010'));
});

test('서명 토큰은 네 언어가 함께 쓰는 기준 값과 같다', () => {
  for (const line of readFileSync(new URL('./header-vectors.tsv', import.meta.url), 'utf8').trim().split('\n')) {
    const [algorithm, salt, saltEncoding, account, now, ttl, unit, encoding, message, token, claims, expected] = line.split('\t');
    const sign = { saltEncoding, algorithm, expiresInSeconds: Number(ttl), milliseconds: unit === 'ms', encoding, message, token, claims: claims === '-' ? '' : claims };
    assert.equal(signToken(sign, account, salt, Number(now) * 1000), expected, algorithm);
  }
});

/** 디코더가 잘못된 글자를 버리면 빈 키나 다른 키로 서명한다. */
const BAD_SALTS = [['hex', 'secret!'], ['hex', 'abc'], ['hex', ''], ['base64', '***'], ['base64', 'abc'], ['base64', 'ab=c'], ['base64', '']];
test('형식에 맞지 않는 salt로는 서명하지 않고, 오류에 salt를 넣지 않는다', () => {
  for (const [saltEncoding, salt] of BAD_SALTS) {
    const sign = { saltEncoding, algorithm: 'hmac-sha256', expiresInSeconds: 0, milliseconds: false, encoding: 'hex', message: '{account}', token: '{signature}', claims: '' };
    assert.throws(() => signToken(sign, 'order', salt, 0), (e) => /salt is (not|empty)/.test(e.message) && (!salt || !e.message.includes(salt)), `${saltEncoding} ${salt}`);
  }
});

test('확장 헤더는 다시 보낼 때도 새로 만들고, 값이 없으면 시작하지 않는다', async () => {
  const seen = [];
  const server = createServer((req, res) => { seen.push([req.headers['x-caller-token'], req.headers['x-made']]); res.writeHead(seen.length === 1 ? 503 : 200).end(); });
  await new Promise((done) => server.listen(0, done));
  let made = 0;
  registerHeaderProvider('made', (method, path) => `${method} ${path} ${++made}`);
  const base = `http://localhost:${server.address().port}`;
  const rules = [{ name: 'X-Caller-Token', kind: 'env', source: 'CALLER' }, { name: 'X-Made', kind: 'provider', source: 'made' }];
  const policies = [{ method: 'PUT', path: '/items', timeoutMs: 5000, attemptMs: 1000, attempts: 2, headers: rules }];
  try {
    await policyFetch(base, policies, { CALLER: 'token' })(`${base}/items`, { method: 'PUT' });
    assert.deepEqual(seen, [['token', 'PUT /items 1'], ['token', 'PUT /items 2']]);
    assert.throws(() => policyFetch(base, policies, {}), /CALLER is missing/);
    assert.throws(() => policyFetch(base, policies, { CALLER: 'a\nb' }), /cannot be put into a header/);
  } finally { server.close(); }
});
