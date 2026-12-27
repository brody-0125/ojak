// 고친 결함의 회귀 시험. 레지스트리와 Keycloak이 떠 있어야 한다.
import { after, before, test } from 'node:test';
import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import { dropGroups, ojak, registry, SOURCE, workspace } from './support.js';

const { checkGenerated, declare, generate } = await import('../lib/generation/codegen.js');
const { callMock, checkDraft, search, users } = await import('../lib/explore.js');
const { lint } = await import('../lib/lint.js');
const { init } = await import('../lib/init.js');
const { keep } = await import('../lib/contracts/fields.js');
const { serveShared } = await import('../lib/mcp.js');
const { requestTopic } = await import('../lib/events/request.js');
const { classify } = await import('../lib/fail.js');

let w;
before(() => { w = workspace(); });
after(async () => { w.remove(); await dropGroups(); });

const file = (path) => readFileSync(`${w.root}/${path}`, 'utf8');
/** 파일을 바꿔 본 뒤 되돌린다. */
async function withFile(path, content, work) {
  const before = existsSync(`${w.root}/${path}`) ? file(path) : undefined;
  writeFileSync(`${w.root}/${path}`, typeof content === 'function' ? content(before) : content);
  try { return await work(); } finally { if (before === undefined) rmSync(`${w.root}/${path}`); else writeFileSync(`${w.root}/${path}`, before); }
}
const display = (uses) => `service: display\nlanguage: typescript\noutput: src/infrastructure/client\n${uses}\n`;
const MANIFEST = 'services/display/ojak.yaml';

test('새 계약도 게시 전에 레지스트리의 형식 검사를 받고, 함께 새로 만든 참조는 위반이 아니다', async () => {
  await registry.publish([], []); // 그룹과 그 그룹의 형식 규칙을 만든다.
  const broken = { artifactId: 'brand-new-openapi', type: 'OPENAPI', owner: 'catalog', contentType: 'application/x-yaml', content: 'openapi: 3.0.3\ninfo: { version: "1" }\npaths:\n  /a:\n    get: { operationId: a }\n', references: [] };
  const rejected = await registry.check([broken], [broken]);
  assert.deepEqual(rejected.map((r) => r.artifactId), ['brand-new-openapi']);
  const other = workspace();
  try {
    requestTopic(other.root, 'commerce.review.flagged.v1', 'review', { format: 'json', key: 'reviewId', purpose: 'test' });
    const all = other.catalog().contracts, added = all.filter((c) => c.artifactId.includes('flagged') || c.artifactId === 'review-asyncapi');
    assert.ok(added.length >= 2);
    assert.deepEqual(await registry.check(all, added), []);
  } finally { other.remove(); }
});

test('읽을 수 없는 요청 주소를 받아도 공용 MCP 서버는 계속 실행한다', async () => {
  const server = await serveShared({ port: 0, log: () => {} }), port = server.address().port;
  const status = (path) => new Promise((done, stop) => httpRequest({ port, path }, (res) => { res.resume(); done(res.statusCode); }).on('error', stop).end());
  try {
    assert.equal(await status('http://['), 400);
    assert.equal(await status('/none'), 404);
  } finally { server.closeAllConnections(); server.close(); }
});

test('비어 있는 operation과 없는 참조는 파일과 줄을 알린다', async () => {
  const spec = 'specs/openapi/review.yaml';
  await withFile(spec, (text) => text.replace(/^paths:\n/m, 'paths:\n  /empty:\n    get:\n'), () => assert.rejects(lint(w.catalog()), /specs\/openapi\/review\.yaml:\d+ paths\.\/empty\.get is empty/));
  await withFile(spec, (text) => text.replace(/^paths:\n/m, "paths:\n  /empty:\n    get:\n      operationId: getEmpty\n      responses:\n        '200':\n          description: ok\n          content:\n            application/json:\n              schema: { $ref: '#/components/schemas/No' }\n"), () => assert.rejects(lint(w.catalog()), /review\.yaml:\d+ .* does not exist: #\/components\/schemas\/No/));
  const json = w.catalog().contracts.find((c) => c.type === 'JSON');
  await assert.rejects(checkDraft(w.catalog(), { id: json.artifactId, content: 'null' }), /not a JSON Schema document/);
});

test('이벤트 JSON 스키마의 $ref를 풀어 코드를 만든다', async () => {
  const catalog = w.catalog(), p = catalog.projects.find((x) => x.language && !x.external && x.events && Object.keys(x.events).some((id) => catalog.byId.get(id)?.type === 'JSON'));
  const id = Object.keys(p.events).find((k) => catalog.byId.get(k)?.type === 'JSON'), path = `specs/${catalog.byId.get(id).file}`;
  const schema = JSON.parse(file(path));
  schema.$defs = { Money: { type: 'object', properties: { amount: { type: 'integer' } }, required: ['amount'] } };
  schema.properties.fee = { $ref: '#/$defs/Money' };
  await withFile(path, JSON.stringify(schema), () => generate(w.catalog(), [w.catalog().project(p.name)], { source: 'local' }));
});

test('선언한 필드를 바꾸면 빠진 필드를 알린다', async () => {
  await withFile(MANIFEST, display('uses:\n  catalog:\n    apis:\n      getProduct: [productId, name]'), () => {
    assert.deepEqual(declare(w.catalog(), 'display', 'catalog', ['getProduct'], ['productId']).removed, { getProduct: ['name'] });
  });
});

test('게시 전의 계약이면 CLI와 MCP가 각각 다음 할 일을 알린다', async () => {
  await assert.rejects(generate(w.catalog(), [w.catalog().project('display')]), (e) => /run again with --local/.test(e.hint.cli) && /Run ojak update display --local/.test(e.hint.mcp));
});

test('__proto__나 constructor는 없는 필드로 알린다', () => {
  const schema = { type: 'object', properties: { a: { type: 'string' } } };
  for (const name of ['constructor', '__proto__', 'toString']) assert.throws(() => keep(schema, [name]), new RegExp(name));
});

test('init은 계약 ID에 쓸 수 없는 이름을 거절하고, 이미 있는 파일의 이름을 알린다', () => {
  const dir = mkdtempSync(`${tmpdir()}/init-`), ci = { project: 'p', ref: 'main', image: 'i' };
  try {
    writeFileSync(`${dir}/package.json`, '{}');
    assert.throws(() => init({ service: 'order api' }, ci, dir), /cannot be used in a contract ID/);
    writeFileSync(`${dir}/ojak.yaml`, 'service: order\nlanguage: typescript\n');
    assert.equal(init({}, ci, dir).config.service, 'order');
    assert.throws(() => init({ service: 'other' }, ci, dir), /already has an ojak\.yaml\. To change service/);
  } finally { rmSync(dir, { recursive: true }); }
});

test('subscribe는 topic 전용 옵션을 거절한다', () => {
  const r = ojak('request', 'subscribe', 'order.created', '--service', 'display', '--days', '3');
  assert.match(r.stderr, /--days is used only with ojak request topic/);
});

test('없는 owner로 찾으면 빈 결과 대신 서비스 목록을 알린다', () => {
  assert.throws(() => search(w.catalog(), { owner: 'ordr' }), /No service named ordr owns a contract\. .*Owners: .*order/);
});

test('모의 호출의 경로 값으로 . 과 .. 을 받지 않는다', async () => {
  for (const productId of ['.', '..']) await assert.rejects(callMock(w.catalog(), { id: 'catalog-openapi', operation: 'getProduct', params: { productId } }), /productId cannot be \. or \.\./);
});

test('등록되지 않은 서비스를 적으면 파일과 서비스 목록을 알린다', async () => {
  const lock = 'services/display/ojak.lock.json';
  await generate(w.catalog(), [w.catalog().project('display')], { source: 'local' });
  assert.ok(existsSync(`${w.root}/${lock}`));
  await withFile(MANIFEST, display('uses:\n  ordr:\n    apis: [getOrder]'), async () => {
    await assert.rejects(generate(w.catalog(), [w.catalog().project('display')], { source: 'local' }), /services\/display\/ojak\.yaml: No service named ordr owns a contract\. Did you mean order\? Owners: /);
    assert.match((await checkGenerated(w.catalog(), w.catalog().project('display'))).problems.join('\n'), /No service named ordr owns a contract/);
  });
});

test('서비스를 빼면 지운 파일 수와 연결 설정에 남은 곳을 알린다', async () => {
  const lock = 'services/display/ojak.lock.json', original = existsSync(`${w.root}/${lock}`) ? file(lock) : undefined;
  await withFile(MANIFEST, display('uses:\n  catalog:\n    apis: [getProduct]\n  point:\n    apis: [getPointBalance]'), async () => {
    await generate(w.catalog(), [w.catalog().project('display')], { source: 'local' });
    writeFileSync(`${w.root}/${MANIFEST}`, display('uses:\n  catalog:\n    apis: [getProduct]'));
    const [result] = await generate(w.catalog(), [w.catalog().project('display')], { source: 'local' });
    assert.match(result.moved.join('\n'), /Removed \d+ generated file\(s\) of point/);
  });
  if (original !== undefined) writeFileSync(`${w.root}/${lock}`, original);
});

test('API 하나의 사용처를 물으면 그 API를 호출할 수 있는 서비스만 답한다', async () => {
  const catalog = w.catalog();
  const [id, doc] = [...catalog.docs].find(([, d]) => Object.values(d.paths ?? {}).flatMap(Object.values).some((op) => op?.['x-allowed-callers']));
  const op = Object.values(doc.paths).flatMap(Object.values).find((o) => o?.['x-allowed-callers']);
  assert.deepEqual((await users(catalog, { id, operation: op.operationId })).allowedCallers ?? [], [...op['x-allowed-callers']].sort());
});

test('레지스트리 앞의 프록시가 502를 주면 받아 둔 계약을 쓴다', async () => {
  const cache = mkdtempSync(`${tmpdir()}/cache-`), proxy = createServer((req, res) => res.writeHead(502).end());
  await new Promise((done) => proxy.listen(0, done));
  try {
    mkdirSync(`${cache}/ojak`);
    writeFileSync(`${cache}/ojak/${encodeURIComponent(`http://localhost:${proxy.address().port}/apis/registry/v3 commerce`)}.json`, '[]');
    const env = { ...process.env, CI: '', XDG_CACHE_HOME: cache, REGISTRY_URL: `http://localhost:${proxy.address().port}`, REGISTRY_GROUP: 'commerce' };
    const { spawn } = await import('node:child_process');
    const child = spawn('node', ['-e', `const r = await import('${SOURCE}platform/lib/registry.js'); console.log((await r.registered()).stale)`, '--input-type=module'], { env });
    let out = ''; child.stdout.on('data', (d) => (out += d)); child.stderr.on('data', (d) => (out += d));
    await new Promise((done) => child.on('close', done));
    assert.match(out, /^true$/m, out);
  } finally { proxy.close(); rmSync(cache, { recursive: true }); }
});

test('다른 초안을 검사하는 중이면 기다릴 시간과 함께 BUSY로 알린다', async () => {
  const { checkInWorker } = await import('../lib/draft-worker.js');
  const e = await checkInWorker(w.catalog(), {}, 'me', { each: 0, all: 0 }).catch((x) => x);
  const { code, retryable, retryAfter } = classify(e);
  assert.deepEqual([code, retryable], ['BUSY', true]);
  assert.ok(Number.isInteger(retryAfter) && retryAfter >= 1);
});

test('도움말이 Kkachi와 Kotlin을 설명한다', () => {
  assert.match(ojak('init', '--help').stdout, /Java or Kotlin/);
});

test('모의 서버 등록 권한이 없으면 CI가 등록한다고 알린다', async () => {
  const server = createServer((req, res) => (req.url === '/-/info' ? res.end('{"name":"seopdari"}') : res.writeHead(403, { 'content-type': 'application/json' }).end('{}')));
  await new Promise((done) => server.listen(0, done));
  const { spawn } = await import('node:child_process');
  try {
    const child = spawn('node', [`${SOURCE}platform/ojak.js`, 'mock'], { env: { ...process.env, MOCK_SERVER_URL: `http://localhost:${server.address().port}` } });
    let out = ''; child.stderr.on('data', (d) => (out += d));
    await new Promise((done) => child.on('close', done));
    assert.match(out, /CI runs ojak mock after a merge/);
  } finally { server.close(); }
});

test('P-3 초안 검사 스레드는 규칙 검사 모듈도 미리 불러온다', () => {
  assert.match(readFileSync(`${SOURCE}platform/lib/draft-worker.js`, 'utf8'), /import\('\.\/lint\.js'\)/);
});

test('Go의 연결 설정 파일 두 개가 한 폴더에 있게 되면 만들기 전에 알린다', async () => {
  const dir = 'services/gosample';
  mkdirSync(`${w.root}/${dir}`, { recursive: true });
  writeFileSync(`${w.root}/${dir}/go.mod`, 'module example.com/gosample\n');
  writeFileSync(`${w.root}/${dir}/ojak.yaml`, 'service: gosample\nlanguage: go\noutput: internal/generated\nuses:\n  catalog:\n    apis: [getProduct]\n    owned: internal/clients/catalog.go\n  point:\n    apis: [getPointBalance]\n');
  try {
    await assert.rejects(generate(w.catalog(), [w.catalog().project('gosample')], { source: 'local' }), /would both define Clients and New/);
    assert.ok(!existsSync(`${w.root}/${dir}/internal`));
  } finally { rmSync(`${w.root}/${dir}`, { recursive: true }); }
});

test('--operations에 이름이 하나도 없으면 알린다', () => {
  const r = ojak('add', 'display', '--service', 'point', '--operations', ',');
  assert.match(r.stderr, /--operations has no API name/);
});

test('paths의 확장 필드는 비었다고 알리지 않고, 값이 있는 항목은 사실대로 알린다', async () => {
  const spec = 'specs/openapi/review.yaml';
  await withFile(spec, (text) => text.replace(/^paths:\n/m, 'paths:\n  x-note: hi\n'), () => lint(w.catalog()));
  await withFile(spec, (text) => text.replace(/^paths:\n/m, 'paths:\n  /empty: hi\n'), () => assert.rejects(lint(w.catalog()), /paths\.\/empty is not a path item/));
});

const said = (...args) => { const r = ojak(...args); return { code: r.status, out: r.stdout, err: r.stderr }; };

test('긴 이름은 비교하지 않고, 오류 문구와 MCP 인자의 길이를 줄인다', async () => {
  const { nearest } = await import('../lib/discovery/near.js');
  const long = 'a'.repeat(400_000), started = Date.now();
  assert.equal(nearest(long, ['order-openapi']), undefined);
  assert.ok(Date.now() - started < 100);
  assert.throws(() => search(w.catalog(), { owner: long }), (e) => e.message.length < 1000);
});

test('레지스트리가 아닌 서버의 404는 등록되지 않음으로 읽지 않는다', async () => {
  const server = createServer((req, res) => res.writeHead(404, { 'content-type': 'application/json' }).end('{"error":"not found"}'));
  await new Promise((done) => server.listen(0, done));
  const { spawn } = await import('node:child_process');
  try {
    const child = spawn('node', [`${SOURCE}platform/ojak.js`, 'users', 'order-api', 'getOrder'], { env: { ...process.env, REGISTRY_URL: `http://localhost:${server.address().port}` } });
    let out = ''; child.stderr.on('data', (d) => (out += d));
    const code = await new Promise((done) => child.on('close', done));
    assert.equal(code, 2, out);
    assert.match(out, /is not the registry/);
  } finally { server.close(); }
});

test('impact --json은 check_impact와 같은 형식이다', () => {
  const found = JSON.parse(said('impact', '--json').out);
  assert.deepEqual(Object.keys(found), ['env', 'safe', 'contracts']);
});

test('모의 호출은 path, query, header를 스펙대로 보내고, 없는 이름과 빠진 값을 보내기 전에 알린다', async () => {
  const catalog = w.catalog(), id = 'order-openapi';
  await assert.rejects(callMock(catalog, { id, operation: 'createOrder', params: { foo: '1' } }), /This parameter is not in the spec: foo\. Available parameters: /);
  await assert.rejects(callMock(catalog, { id, operation: 'createOrder', params: {} }), /params needs a value for .*X-Member-Id/);
  await assert.rejects(callMock(catalog, { id, operation: 'createOrder', params: { Authorization: 'x' } }), /not in the spec: Authorization/);
});

test('ojak add는 order, order-api, order-openapi를 받고, 없는 이름은 같은 형식과 NOT_FOUND로 알린다', async () => {
  const { serviceNamed } = await import('../lib/generation/codegen.js');
  for (const name of ['catalog', 'catalog-api', 'catalog-openapi']) assert.equal(serviceNamed(w.catalog(), name), 'catalog');
  for (const [work, message] of [
    [() => declare(w.catalog(), 'display', 'ordr', ['getOrder']), /No service named ordr owns a contract\. Did you mean order\? Owners: /],
    [() => declare(w.catalog(), 'display', 'order-api', ['getOrdr']), /order-openapi has no such API: getOrdr\. Did you mean getOrder\? Available APIs: /],
    [() => w.catalog().project('ordr'), /This repository has no service named ordr\. .*Services: /],
  ]) assert.throws(work, (e) => message.test(e.message) && classify(e).code === 'NOT_FOUND');
});

test('이해하지 못한 옵션과 빠진 값을 이름과 함께 알린다', () => {
  for (const [args, message] of [
    [['mcp', '--port', '8080'], /Use --port only with --http/],
    [['show', 'order-api', 'getOrder', '--versions'], /Use --versions without an operationId/],
    [['fields', 'order-api', 'getOrder', '--service', 'display'], /Use --service only with --only/],
    [['can-i-deploy'], /The service is missing/],
    [['record-deploy', 'all'], /--env is missing/],
    [['contract-test', 'order', '--endpoint', 'localhost:1'], /--endpoint is an address that starts with http/],
    [['request', 'foo', 'bar'], /Unknown request: foo/],
    [['show', 'order-api', '--fields', 'a'], /Give --caller together with --fields/],
    [['search', 'a', '--outline'], /Use only one of words, --any and --outline/],
    [['mcp', '--http', '--port', '99999'], /--port takes a number from 1 to 65535/],
    [['show', ''], /The contract is missing/],
  ]) { const r = said(...args); assert.equal(r.code, 2, `${args}: ${r.out}${r.err}`); assert.match(r.err, message); }
  assert.match(said('--help').out, /Exit codes: 0 success/);
});

test('열 수 없는 주소와 사용 중인 포트는 stack trace 없이 알린다', async () => {
  const busy = createServer(); await new Promise((done) => busy.listen(0, '127.0.0.1', done));
  try {
    const r = said('mcp', '--http', '--port', String(busy.address().port));
    assert.equal(r.code, 2, r.err);
    assert.match(r.err, /^Cannot listen on .*EADDRINUSE/);
    assert.doesNotMatch(r.err, /\n\s+at /);
  } finally { busy.close(); }
});

test('없는 버전은 있는 버전을 알리고, AsyncAPI의 format은 asyncapi다', async () => {
  const { compareVersions, show } = await import('../lib/explore.js');
  await registry.publish([], []);
  const catalog = w.catalog(), own = catalog.contracts.filter((c) => c.artifactId === 'review-openapi');
  await registry.publish(catalog.contracts, own);
  await assert.rejects(compareVersions(catalog, { id: 'review-openapi', from: '99' }), /has no version 99\. Available versions: 1/);
  assert.equal((await show(async () => catalog, { id: 'order-asyncapi' })).format, 'asyncapi');
});

test('realm 주소가 틀리면 계정이 아니라 주소를 확인하라고 알린다', () => {
  const r = spawnSync('node', [`${SOURCE}platform/ojak.js`, 'users', 'order-api'], { encoding: 'utf8', env: { ...process.env, KEYCLOAK_REALM_URL: 'http://localhost:8180/realms/nope' } });
  assert.match(r.stderr, /There is no Keycloak realm at http:\/\/localhost:8180\/realms\/nope/);
});

test('환경 변수 이름은 셸에서 쓸 수 있는 글자만 남긴다', async () => {
  const { variableOf } = await import('../lib/mocks.js');
  assert.equal(variableOf('order.v2'), 'ORDER_V2_URL');
  assert.equal(variableOf('3pl'), '_3PL_URL');
});

test('update_api와 add_api는 CLI와 같은 안내를 하고, 이벤트를 받는 코드의 예시를 돌려준다', async () => {
  const { guidance } = await import('../lib/generation/codegen.js');
  assert.deepEqual(guidance({ missing: undefined, created: 'a.ts', moved: ['m'], requires: ['r'], denied: [] }), ['created a.ts. Set the address and authentication there', 'm', 'r']);
  const mcp = readFileSync(`${SOURCE}platform/lib/mcp.js`, 'utf8');
  assert.match(mcp, /notes: guidance\(made\)[^\n]*receive: made\.receive/);
  assert.match(mcp, /guidance\(\{ \.\.\.result[^\n]*receive: result\.receive/);
});

test('연결 오류는 주소와 원인을 띄어 적는다', () => {
  const r = spawnSync('node', [`${SOURCE}platform/ojak.js`, 'users', 'order-api'], { encoding: 'utf8', env: { ...process.env, KEYCLOAK_REALM_URL: 'http://localhost:1/realms/platform' } });
  assert.match(r.stderr, /http:\/\/localhost:1 \(/);
});
