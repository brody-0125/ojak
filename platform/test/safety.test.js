// 다른 저장소가 등록한 스펙이 생성 코드나 포털에서 실행되지 않게 막는지 본다.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, globSync, mkdirSync, symlinkSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { after, before, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { builtPortal, NO_PORTAL, workspace } from './support.js';
import { newerCommit, requireOwner } from '../lib/ci.js';
import { checkGenerated, generate, verifyGenerator } from '../lib/generation/codegen.js';
import { escapes } from '../lib/paths.js';
import { request } from '../lib/http.js';
import { LANGUAGES } from '../lib/languages/index.js';
import { queryProblems } from '../lib/contracts/graphql.js';
import { lint } from '../lib/lint.js';
import { withExamples } from '../lib/mocks.js';
import { portalData } from '../lib/portal.js';
import { requestSubscription, requestTopic } from '../lib/events/request.js';
import { forGenerator, unsafe, requireKotlinSafe } from '../lib/safety.js';
import { escapeDollars } from '../lib/languages/kotlin.js';

const PORTAL = fileURLToPath(new URL('../portal', import.meta.url));
let w;
before(() => { w = workspace(); });
after(() => w.remove());

const BAD = `'"\`x`;
const spec = (change = () => {}) => {
  const doc = { openapi: '3.0.3', info: { title: "R&D's API", version: '1.0.0', contact: { name: "O'Brien" } }, servers: [{ url: 'https://api.example.com/v1' }],
    paths: { '/items/{item-id}:cancel': { post: { operationId: 'cancelItem', tags: ['item'], description: '매일 */5 분에 실행', parameters: [{ name: 'filter[name]', in: 'query', schema: { type: 'string', pattern: "^['\"]+$" } }],
      responses: { 200: { description: 'ok', content: { '*/*': { schema: { $ref: '#/components/schemas/Item' } } } } } } } },
    components: { schemas: { Item: { type: 'object', required: ['상품명'], properties: { 상품명: { type: 'string', example: "it's" }, example: { type: 'object', properties: { id: { type: 'string' } } } } } } } };
  change(doc, doc.paths['/items/{item-id}:cancel'].post, doc.components.schemas);
  return doc;
};

test('따옴표가 든 설명과 예시, 한글 필드처럼 안전한 스펙은 막지 않는다', () => assert.deepEqual(unsafe(spec()), []));
test('이벤트 스키마는 #으로 자기 자신을 참조할 수 있고, OpenAPI에서는 막는다', () => {
  assert.deepEqual(unsafe({ type: 'object', properties: { previous: { $ref: '#' } } }), []);
  assert.equal(unsafe(spec((d, op, s) => { s.Item.properties.parent = { $ref: '#' }; })).length, 1);
});
test('점이 있거나 밑줄로 시작하는 operationId와 전체가 변수인 서버 주소는 막지 않는다', () => {
  for (const id of ['orders.list', '_list', 'list-items']) assert.deepEqual(unsafe(spec((d, op) => { op.operationId = id; })), [], id);
  for (const url of ['{scheme}://{host}/api', '{base}', '/v1']) assert.deepEqual(unsafe(spec((d) => { d.servers = [{ url }]; })), [], url);
  for (const url of ['{scheme}://"x', '{a b}', 'ftp://a']) assert.equal(unsafe(spec((d) => { d.servers = [{ url }]; })).length, 1, url);
});
test('코드의 문자열이나 주석 밖으로 나올 수 있는 값을 자리마다 찾는다', () => {
  const places = {
    path: (d, op) => { d.paths[`/x${BAD}`] = { get: { ...op, operationId: 'x' } }; },
    server: (d) => { d.servers = [{ url: `http://a/${BAD}` }]; },
    'server scheme': (d) => { d.servers = [{ url: 'javascript:alert(1)' }]; },
    'operation server': (d, op) => { op.servers = [{ url: `http://a/${BAD}` }]; },
    'server variable name': (d) => { d.servers[0].variables = { [BAD]: { default: 'a' } }; },
    'server variable default': (d) => { d.servers[0].variables = { v: { default: BAD } }; },
    'server variable enum': (d, op) => { op.servers = [{ url: 'http://a/{v}', variables: { v: { default: 'a', enum: ['a', BAD] } } }]; },
    operationId: (d, op) => { op.operationId = 'a(){}'; },
    tag: (d, op) => { op.tags = [BAD]; },
    parameter: (d, op) => { op.parameters[0].name = BAD; },
    'content type': (d, op) => { op.responses[200].content[BAD] = {}; },
    'response header': (d, op) => { op.responses[200].headers = { [BAD]: { schema: { type: 'string' } } }; },
    version: (d) => { d.info.version = BAD; },
    schema: (d, op, s) => { s[BAD] = { type: 'object' }; },
    property: (d, op, s) => { s.Item.properties[BAD] = { type: 'string' }; },
    // 이름이 example인 필드의 안쪽도 본다.
    'property under example': (d, op, s) => { s.Item.properties.example.properties[BAD] = { type: 'string' }; },
    'outside reference': (d, op, s) => { s.Item.properties.a = { $ref: 'http://evil.example.com/a.yaml' }; },
    'security header': (d) => { d.components.securitySchemes = { k: { type: 'apiKey', in: 'header', name: BAD } }; },
  };
  for (const [place, change] of Object.entries(places)) assert.equal(unsafe(spec(change)).length > 0, true, place);
});
test('선언한 타입이나 enum과 다른 기본값은 막는다', () => {
  const check = (schema) => unsafe(spec((d, op, s) => { s.Kind = { type: 'string', enum: ['a', 'b'] }; s.Item.properties.x = schema; })).length;
  const call = 'System.exit(1)', kind = { $ref: '#/components/schemas/Kind' }, items = { type: 'integer' };
  for (const schema of [{ type: 'string', enum: ['a'], default: call }, { type: 'integer', default: call }, { type: 'boolean', default: call }, { ...kind, default: call }, { allOf: [kind], default: call },
    { oneOf: [{ type: 'string' }, items], default: call }, { type: ['string', 'integer'], default: call }, { type: 'array', items, default: [call] }, { type: 'object', default: call }, { default: call }, { type: 'integer', enum: [1, call] }])
    assert.equal(check(schema), 1, JSON.stringify(schema));
  for (const schema of [{ type: 'string', default: "it's (1)" }, { type: 'string', enum: ['a'], default: 'a' }, { type: 'integer', default: 1 }, { type: ['string', 'null'], default: 'x' }, { type: 'string', default: null }, { allOf: [kind], default: 'a' },
    { anyOf: [{ type: 'string' }, { type: 'null' }], default: 'x' }, { type: 'array', items: kind, default: ['a'] }, { type: 'object', default: {} }, { enum: ['a', 'b'] }])
    assert.equal(check(schema), 0, JSON.stringify(schema));
});
test('생성기에는 확장 필드를 넘기지 않고, 설명문은 주석을 끝내지 못한다', () => {
  const doc = forGenerator(spec((d, op, s) => { op['x-operation-extra-annotation'] = '@Evil'; s.Item.description = '끝 */ evil() /*'; s.Item.properties['x-size'] = { type: 'string' }; }));
  const op = doc.paths['/items/{item-id}:cancel'].post;
  assert.equal('x-operation-extra-annotation' in op, false);
  assert.equal(doc.components.schemas.Item.description, '끝 * / evil() /*');
  assert.ok(doc.components.schemas.Item.properties['x-size'], '이름이 x-로 시작하는 필드는 남긴다');
});
test('스펙에 적은 확장 설정은 모의 서버에 넘기지 않는다', () => {
  const evil = { dispatcher: 'SCRIPT', dispatcherRules: 'log.info("x")' }, methods = ['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace'];
  const planted = structuredClone(spec());
  planted.paths = { '/x': Object.fromEntries(methods.map((m) => [m, { operationId: m, responses: { 200: { description: 'ok', content: { 'application/json': { schema: { $ref: '#/components/schemas/Item' } } } } }, callbacks: { c: {} } }])) };
  const NAMES = ['properties', 'schemas', 'responses', 'content']; // 키가 이름인 자리에서는 확장 필드가 아니라 이름이 x-로 시작하는 항목이다.
  const plant = (node, at) => {
    if (!node || typeof node !== 'object') return;
    for (const [key, v] of Object.entries(node)) plant(v, key);
    if (!Array.isArray(node) && !NAMES.includes(at)) Object.assign(node, { 'x-vendor': { labels: { a: 'b' } }, 'x-vendor-operation': evil });
  };
  plant(planted);
  const text = JSON.stringify(withExamples(planted)), doc = JSON.parse(text);
  assert.doesNotMatch(text, /SCRIPT|labels|callbacks/);
  assert.deepEqual(Object.keys(doc.paths['/x']).sort(), ['delete', 'get', 'patch', 'post', 'put']);
  for (const op of Object.values(doc.paths['/x'])) assert.equal(op['x-vendor-operation'], undefined);
});
test('정책 표의 값은 문자열 밖으로 나오지 못한다', async () => {
  const path = `/x',attempts:(globalThis.MARK=1),b:'\\`, row = { method: 'GET', path, timeoutMs: 1, attemptMs: 1, attempts: 1 };
  const { text } = LANGUAGES.typescript.policyFile({}, 'x', 'a', [row]), file = `${w.root}/policy.mjs`;
  writeFileSync(file, text.replace(/^import type.*$/m, '').replace(': readonly CallPolicy[]', ''));
  assert.equal((await import(file)).callPolicies[0].path, path);
  assert.equal(globalThis.MARK, undefined);
});
test('위험한 스펙은 등록하기 전에 lint가 막고, 이미 등록됐어도 코드를 만들지 않는다', async () => {
  const file = 'specs/openapi/point.yaml', original = readFileSync(`${w.root}/${file}`, 'utf8');
  w.edit(file, 'paths:\n', `paths:\n  "/x\\"y":\n    get: { operationId: evil, responses: { '200': { description: ok } } }\n`);
  const found = (await lint(w.catalog())).filter((p) => p.rule === 'code-safe');
  assert.deepEqual(found.map((p) => p.file), [file]);
  await assert.rejects(generate(w.catalog(), [w.catalog().project('order')], { source: 'local' }), /point-openapi: This value cannot be put into generated code/);
  writeFileSync(`${w.root}/${file}`, original);
});
test('포털 화면은 다른 팀이 쓴 글을 태그나 스크립트로 넣지 않는다', () => {
  const read = (f) => readFileSync(`${PORTAL}/${f}`, 'utf8'), files = globSync('src/**/*.{astro,ts}', { cwd: PORTAL });
  assert.ok(files.length > 10);
  assert.deepEqual(files.filter((f) => /set:html|innerHTML|outerHTML|insertAdjacentHTML|document\.write|define:vars/.test(read(f))), []);
  const [, policy] = /http-equiv="Content-Security-Policy" content="([^"]+)"/.exec(read('src/layouts/Page.astro'));
  assert.match(policy, /script-src 'self';/); assert.doesNotMatch(policy, /unsafe-/);
});
test('다른 팀이 쓴 글로 포털 화면을 만들어도 스크립트가 되지 않는다', { skip: NO_PORTAL }, async () => {
  const catalog = w.catalog(), evil = `"><script>1</script><img src=x onerror=1> {1}`;
  for (const t of catalog.topics.values()) for (const s of t.subscribers) s.purpose = evil;
  // 풀어 둔 문서는 함께 쓰므로 사본을 고친다.
  for (const [id, doc] of catalog.docs) catalog.docs.set(id, structuredClone(doc));
  for (const doc of catalog.docs.values()) {
    doc.info.title += evil; doc.info.contact = { ...doc.info.contact, name: `../${evil}` };
    for (const op of Object.values(doc.paths ?? {}).flatMap((p) => Object.values(p))) { op.summary = evil; op.description = evil; if (op['x-allowed-callers']) op['x-allowed-callers'] = [evil]; }
  }
  const proposal = { name: evil, contract: 'order-openapi', service: 'order', revision: 1, at: '2026-01-01T00:00:00Z', url: `https://example.com/${evil}`, merged: false, changes: [{ kind: 'Added', id: evil, summary: evil }], broken: false };
  const data = portalData(catalog, { proposals: [proposal], about: { domains: { all: { title: evil, description: evil } }, services: { order: { domain: 'all', description: evil, links: [{ title: evil, url: 'https://example.com/' }] } }, synonyms: [] } });
  const { render } = await import(pathToFileURL(`${builtPortal()}/server/entry.mjs`)), encoded = encodeURIComponent;
  const pages = ['/', '/apis/', '/events/', '/services/', '/teams/', '/health/', '/map/', '/search/', ...data.apis.map((a) => `/apis/${a.id}/`), ...data.events.map((e) => `/events/${e.id}/`), ...data.services.flatMap((s) => [`/services/${s.id}/`, ...s.specs.map((x) => `/services/${s.id}/${x.type}/`)]), `/none/${encoded(evil)}/`];
  let seen = 0;
  for (const path of pages) {
    const { status, body } = await render(new Request(`http://localhost${path}`), data);
    assert.equal(status, path.startsWith('/none') ? 404 : 200, path);
    seen += body.includes('&lt;img src=x');
    // 따옴표 안의 속성값에서는 <가 태그를 시작하지 않는다. 따옴표를 빠져나온 글만 남긴다.
    assert.doesNotMatch(body.replace(/="[^"]*"/g, ''), /<script>|<img/, path);
  }
  assert.ok(seen > catalog.docs.size);
});

test('CI의 저장소는 자기 서비스의 계약과 배포 기록만 바꾼다', () => {
  const repositories = { 'shop/core': ['order', 'payment'] }, ci = (path) => ({ CI_PROJECT_PATH: path });
  const owner = (services, env, more) => requireOwner(services, { repositories, env, ...more });
  owner(['order'], ci('shop/core'));
  owner(['point'], {}); // 개발자 PC
  assert.throws(() => owner(['order', 'point'], ci('shop/core')), /does not own these services: point/);
  assert.throws(() => owner(['order'], ci('evil/core')), /repository is not registered/);
  // 포크에서 올린 MR은 확인만 병합할 저장소를 기준으로 하고, 바꾸는 명령은 포크의 권한으로 본다.
  const fork = { CI_PROJECT_PATH: 'someone/core', CI_MERGE_REQUEST_PROJECT_PATH: 'shop/core' };
  owner(['order'], fork, { reading: true });
  assert.throws(() => owner(['point'], fork, { reading: true }), /does not own these services: point/);
  assert.throws(() => owner(['order'], fork), /repository is not registered/);
});
test('기본 브랜치에 새 커밋이 있으면 이전 파이프라인인 것을 안다', async () => {
  const dir = mkdtempSync(`${tmpdir()}/ci-`), git = (...args) => execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { encoding: 'utf8' }).trim();
  git('init', '-q', '-b', 'main'); git('remote', 'add', 'origin', dir);
  const commit = (m) => { git('commit', '-q', '--allow-empty', '-m', m); return git('rev-parse', 'HEAD'); };
  const old = commit('1'), head = commit('2'), at = (sha) => newerCommit({ CI_COMMIT_SHA: sha, CI_DEFAULT_BRANCH: 'main' }, dir);
  assert.deepEqual([await at(old), await at(head), await newerCommit({}, dir)], [head, undefined, undefined]);
  git('remote', 'set-url', 'origin', `${dir}/none`);
  await assert.rejects(at(old), /Could not check the latest commit/);
  rmSync(dir, { recursive: true });
});
test('서버가 연결만 받고 답하지 않으면 어느 서버인지 알리고 멈춘다', async () => {
  const server = createServer(() => {}).listen(0);
  await new Promise((r) => server.once('listening', r));
  await assert.rejects(request('registry', `http://localhost:${server.address().port}/x`, {}, 200), /No response from registry within 0.2 seconds/);
  server.close();
});
test('서버에 연결하지 못하면 주소와 고칠 설정을 알린다', async () => {
  await assert.rejects(request('registry', 'http://127.0.0.1:1/x'), (e) => e.expected && /Cannot connect to registry: http:\/\/127\.0\.0\.1:1 \(.*REGISTRY_URL/.test(e.message));
});
test('이벤트 이름이 같은 두 서비스의 토픽을 함께 구독할 수 있다', async () => {
  const topics = ['commerce.order.closed.v1', 'commerce.point.closed.v1'];
  for (const [id, service] of [[topics[0], 'order'], [topics[1], 'point']]) requestTopic(w.root, id, service, { format: 'json', key: 'orderId', purpose: '마감을 알린다' });
  for (const id of topics) requestSubscription(w.catalog(), id, 'shipping');
  assert.deepEqual(topics.filter((t) => w.catalog().project('shipping').consumes.includes(t)), topics);
  assert.throws(() => requestSubscription(w.catalog(), topics[0], 'shipping'), /Already subscribed/);
  assert.deepEqual(await lint(w.catalog()), []);
});

test('잠금 파일과 ojak.yaml의 경로가 저장소 밖을 가리키면 아무것도 지우거나 쓰지 않는다', async () => {
  const own = workspace(), victim = `${own.root}-victim.txt`, lock = 'services/shipping/ojak.lock.json', original = readFileSync(`${own.root}/${lock}`, 'utf8');
  const run = () => generate(own.catalog(), [own.catalog().project('shipping')], { source: 'local' });
  writeFileSync(victim, '남아야 함');
  try {
    const changed = JSON.parse(original);
    changed.files[`../../../${victim.split('/').at(-1)}`] = 'x';
    writeFileSync(`${own.root}/${lock}`, JSON.stringify(changed));
    await assert.rejects(run(), /outside the repository/);
    assert.ok(existsSync(victim));
    assert.match((await checkGenerated(own.catalog(), own.catalog().project('shipping'))).problems.join(), /outside the repository/);
    writeFileSync(`${own.root}/${lock}`, original);
    own.edit('services/shipping/ojak.yaml', 'output: internal/generated', 'output: ../../../escape');
    await assert.rejects(run(), /outside the repository/);
  } finally { rmSync(victim, { force: true }); own.remove(); }
});
test('저장소 안의 다른 폴더는 가리킬 수 있고, 밖을 가리키는 링크는 따라가서 확인한다', () => {
  const root = mkdtempSync(`${tmpdir()}/paths-`), base = `${root}/services/a`;
  mkdirSync(base, { recursive: true });
  symlinkSync(tmpdir(), `${base}/out`);
  symlinkSync(`${root}/nowhere`, `${base}/dangling`);
  try {
    assert.deepEqual(['gen', '../b/gen', '../../x'].map((p) => escapes(root, base, p)), [false, false, false]);
    assert.deepEqual(['../../..', 'out/x', 'dangling', 'out/../x'].map((p) => escapes(root, base, p)), [true, true, true, true]);
  } finally { rmSync(root, { recursive: true }); }
});
test('알 수 없는 설정 항목, 빈 ojak.yaml, 충돌이 남은 잠금 파일은 어느 파일인지 알린다', () => {
  const own = workspace(), yaml = 'services/shipping/ojak.yaml', lock = 'services/shipping/ojak.lock.json';
  const [config, locked] = [yaml, lock].map((f) => readFileSync(`${own.root}/${f}`, 'utf8'));
  const load = (file, text) => { writeFileSync(`${own.root}/${file}`, text); try { own.catalog(); return ''; } catch (e) { assert.ok(e.expected, e.stack); return e.message; } finally { writeFileSync(`${own.root}/${file}`, file === yaml ? config : locked); } };
  try {
    assert.match(load(yaml, config.replace('uses:', 'use:')), /shipping\/ojak\.yaml.*use \(did you mean uses/);
    assert.match(load(yaml, ''), /shipping\/ojak\.yaml is empty/);
    assert.match(load(lock, `<<<<<<< HEAD\n${locked}=======\n>>>>>>> other\n`), /shipping\/ojak\.lock\.json still has merge conflict/);
  } finally { own.remove(); }
});
test('읽지 못하는 파일은 종류와 상관없이 파일과 줄을 한 줄로 알리고, 병합하다 남은 표시는 따로 알린다', () => {
  const own = workspace();
  const load = (file, change) => {
    const path = `${own.root}/${file}`, before = readFileSync(path, 'utf8');
    writeFileSync(path, change(before));
    try { own.catalog(); return ''; } catch (e) { assert.ok(e.expected, e.stack); return e.message; } finally { writeFileSync(path, before); }
  };
  // 두 브랜치에서 같은 줄을 고친 것과 같다. 줄 번호는 표시가 시작하는 줄이다.
  const conflicted = (text) => { const lines = text.split('\n'), at = lines.findIndex((l, i) => i > 7 && l.startsWith(' ')); lines.splice(at, 1, '<<<<<<< HEAD', lines[at], '=======', lines[at], '>>>>>>> other'); return lines.join('\n'); };
  try {
    for (const file of ['specs/openapi/order.yaml', 'specs/openapi/order.overlay.yaml', 'specs/asyncapi/order.yaml', 'specs/graphql/display.graphql', 'specs/json-schema/order.confirmed.v1.schema.json', 'specs/proto/commerce/wms/v1/outbound_shipped.proto', 'services/shipping/ojak.yaml']) {
      const line = conflicted(readFileSync(`${own.root}/${file}`, 'utf8')).split('\n').indexOf('<<<<<<< HEAD') + 1;
      const said = load(file, conflicted);
      assert.ok(said.startsWith(`${file}:${line} This file still has merge conflict markers.`), `${file}\n${said}`);
      assert.ok(!said.includes('\n'), said);
    }
    assert.match(load('specs/asyncapi/order.yaml', (t) => `${t}\nbad: [1`), /^specs\/asyncapi\/order\.yaml:\d+ Cannot read the YAML: /);
    assert.match(load('specs/graphql/display.graphql', (t) => `${t}\ntype Broken {`), /^specs\/graphql\/display\.graphql:\d+ Cannot read the GraphQL schema: /);
    // 따옴표 안내는 목록 안에 []가 있는 줄이 틀렸을 때만 붙인다.
    assert.match(load('services/shipping/ojak.yaml', (t) => `${t}\nx: [a, skus[].price`), /quote a field such as skus/);
    assert.doesNotMatch(load('services/shipping/ojak.yaml', (t) => `${t}\n  x: "a`), /quote a field/);
  } finally { own.remove(); }
});
test('GraphQL 쿼리에 병합하다 남은 표시가 있으면 그 줄을 알린다', () => {
  const schema = 'type Query { a: String }';
  const [problem] = queryProblems(schema, schema, [{ file: 'queries/Home.graphql', text: '{\n<<<<<<< HEAD\n  a\n=======\n  b\n>>>>>>> other\n}' }]);
  assert.deepEqual([problem.path, problem.level], ['queries/Home.graphql', 'block']);
  assert.match(problem.message, /^line 2: This file still has merge conflict markers\./);
});

test('내려받은 코드 생성기는 SHA-256이 다르면 지우고 멈춘다', () => {
  const dir = mkdtempSync(`${tmpdir()}/ojak-jar-`), jar = `${dir}/generator.jar`;
  writeFileSync(jar, 'changed');
  assert.throws(() => verifyGenerator(jar), /SHA-256 of the code generator differs/);
  assert.equal(existsSync(jar), false);
  rmSync(dir, { recursive: true, force: true });
});

test('글자로 적은 유니코드 이스케이프가 든 이름, 타입과 다른 기본값, x-enum-varnames는 생성기에 닿지 않는다', () => {
  const U = '\\u0022+x+\\u0022';
  const doc = (more) => ({ openapi: '3.0.3', info: { title: 't', version: '1' }, paths: {}, ...more });
  const blocked = [
    { components: { securitySchemes: { k: { type: 'apiKey', in: 'header', name: U } } } },
    { components: { schemas: { S: { type: 'object', properties: { [U]: { type: 'string' } } } } } },
    { paths: { '/a': { get: { operationId: 'a', responses: { 200: { description: 'ok', content: { [`application/${U}`]: {} } } } } } } },
    { components: { schemas: { S: { type: 'boolean', default: 'x()' } } } },
    { components: { schemas: { S: { type: 'string', enum: ['a'], default: 'x()' } } } },
  ];
  for (const more of blocked) assert.notDeepEqual(unsafe(doc(more)), [], JSON.stringify(more));
  const given = forGenerator(doc({ components: { schemas: { S: { type: 'string', enum: ['a'], 'x-enum-varnames': ['A; x()'] } } } }));
  assert.equal(JSON.stringify(given).includes('x-enum-varnames'), false);
});

test('백슬래시 하나로 끝나는 값은 어느 자리에서도 생성기에 넘기지 않는다', () => {
  const B = 'a\\';
  const base = () => ({ openapi: '3.0.3', info: { title: 't', version: '1' }, paths: { '/a': { get: { operationId: 'a', responses: { 200: { description: 'ok' } } } } } });
  const places = {
    '미디어 타입': (d) => { d.paths['/a'].get.responses[200].content = { [B]: {} }; },
    '파라미터 이름': (d) => { d.paths['/a'].get.parameters = [{ name: B, in: 'query', schema: { type: 'string' } }]; },
    '헤더 이름': (d) => { d.paths['/a'].get.responses[200].headers = { [B]: { schema: { type: 'string' } } }; },
    '속성 이름': (d) => { d.components = { schemas: { S: { type: 'object', properties: { [B]: { type: 'string' } } } } }; },
    'API 키 이름': (d) => { d.components = { securitySchemes: { k: { type: 'apiKey', in: 'header', name: B } } }; },
    '기본값': (d) => { d.components = { schemas: { S: { type: 'string', default: B } } }; },
    'enum': (d) => { d.components = { schemas: { S: { type: 'string', enum: [B] } } }; },
    'pattern': (d) => { d.components = { schemas: { S: { type: 'string', pattern: B } } }; },
    'OAuth 주소': (d) => { d.components = { securitySchemes: { o: { type: 'oauth2', flows: { implicit: { authorizationUrl: B, scopes: {} } } } } }; },
  };
  for (const [place, put] of Object.entries(places)) {
    const doc = base();
    put(doc);
    assert.ok(unsafe(doc).length > 0, place);
  }
  const doc = base();
  doc.info.description = B;
  doc.components = { schemas: { S: { type: 'string', example: B, description: 'two\\\\' } } };
  assert.deepEqual(unsafe(doc), []);
  const out = forGenerator(doc);
  assert.equal(out.info.description, `${B} .`);
  assert.equal(out.components.schemas.S.example, `${B} .`);
  assert.equal(out.components.schemas.S.description, 'two\\\\');
});

test('Kotlin이 실행하는 $ 표현이 든 기본값과 enum은 Kotlin 코드를 만들지 않는다', () => {
  const withValue = (schema) => ({ components: { schemas: { M: { type: 'object', properties: { a: schema } } } } });
  for (const schema of [{ type: 'string', default: '${System.exit(1)}' }, { type: 'string', enum: ['x', '$key'] }, { type: 'array', items: { type: 'string' }, default: ['${"x"}'] }]) {
    assert.throws(() => requireKotlinSafe('m', withValue(schema)), /cannot be put into generated Kotlin code/);
  }
  // 금액 표기와 설명, 예시, $ref는 막지 않는다.
  requireKotlinSafe('m', withValue({ type: 'string', default: '$100', description: '${x}', example: '${x}' }));
  requireKotlinSafe('m', withValue({ $ref: '#/components/schemas/M' }));
});

test('Kotlin API 파일의 이름과 경로에 든 $는 글자 그대로 남는다', () => {
  assert.equal(escapeDollars('put("$filter", x); path = "/a/$count"; h["X-$trace"] = "\\$done"'), 'put("\\$filter", x); path = "/a/\\$count"; h["X-\\$trace"] = "\\$done"');
});
