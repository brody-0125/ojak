// 인수 조건(../ACCEPTANCE.ko.md)을 실행 중인 모의 서버에 확인한다.
//   node acceptance/run.mjs
import { execFileSync } from 'node:child_process';
import http from 'node:http';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import assert from 'node:assert/strict';
import grpc from '@grpc/grpc-js';
import { loadSync } from '@grpc/proto-loader';
import { Kafka, logLevel } from 'kafkajs';

const HTTP = process.env.MOCK_SERVER_URL ?? 'http://localhost:8586';
const GRAPHQL = process.env.GRAPHQL_URL ?? HTTP;
const GRPC = process.env.GRPC_ADDRESS ?? 'localhost:9091';
const BROKERS = process.env.KAFKA_BROKERS ?? 'localhost:9092';
process.env.MOCK_SERVER_URL = HTTP;
const { upload, token } = await import('./upload.mjs');
const here = (path) => new URL(path, import.meta.url);

const results = [];
async function check(id, title, expected, { actual }) {
  let got;
  try {
    got = await actual();
    assert.deepEqual(got, expected);
    results.push({ id, title, ok: true });
  } catch (e) {
    results.push({ id, title, ok: false, got: got ?? e.message, want: expected });
  }
}

// 산출물을 올린다.
for (const [file, main] of [['display.graphql', true], ['display.examples.yaml', false], ['stock.proto', true], ['stock.examples.yaml', false], ['orders.asyncapi.yaml', true]]) {
  const done = await upload(file, main);
  assert.equal(done.status, 201, `${file}: ${done.status} ${done.text}`);
}
await new Promise((r) => setTimeout(r, 2000));

// GraphQL
const gql = `${GRAPHQL}/graphql/Display%20GraphQL/1.0`;
const ask = async (body, url = gql) => {
  const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const text = await r.text();
  return r.headers.get('content-type')?.includes('json') ? { status: r.status, ...JSON.parse(text) } : { status: r.status, text };
};
const q = (query, more) => () => ask({ query, ...more });
const ok = (data) => ({ status: 200, data });
await check('G-1', '요청한 필드만 반환한다', ok({ page: { id: 'p1', title: 'Home' } }), { actual: q('{ page(slug: "home", client: {platform: WEB, appVersion: "1"}) { id title } }') });
await check('G-2', '객체 인자가 있는 필드는 첫 예시로 답한다', ok({ page: { id: 'p1' } }), { actual: q('{ page(slug: "event") { id } }') });
await check('G-3', 'scalar 인자의 값으로 예시를 고른다', ok({ stock: 9 }), { actual: q('{ stock(sku: "B") }') });
await check('G-4', '변수의 값으로 예시를 고른다', ok({ stock: 9 }), { actual: q('query($s: String!){ stock(sku: $s) }', { variables: { s: 'B' } }) });
await check('G-5', '별칭과 여러 필드를 한 응답에 모은다', ok({ x: 3, y: 9 }), { actual: q('{ x: stock(sku: "A") y: stock(sku: "B") }') });
await check('G-6', '맞는 예시가 없으면 400', { status: 400, text: 'No matching response found' }, { actual: q('{ stock(sku: "Z") }') });
await check('G-7', '없는 operation은 404', { status: 404, text: "No 'nothing' operation found" }, { actual: q('{ nothing { id } }') });
await check('G-8', '문법 오류는 400', 400, { actual: async () => (await ask({ query: '{ page(' })).status });
await check('G-9', 'operationName으로 operation을 고른다', ok({ stock: 9 }), { actual: q('query A { stock(sku: "A") } query B { stock(sku: "B") }', { operationName: 'B' }) });
await check('G-10', '__typename', ok({ __typename: 'Query' }), { actual: q('{ __typename }') });
await check('G-11', '없는 서비스는 404', { status: 404, text: 'The service Display GraphQL with version 9.9 does not exist!' }, { actual: () => ask({ query: '{ a }' }, gql.replace('1.0', '9.9')) });
await check('G-12', 'GET으로도 요청할 수 있다', ok({ stock: 3 }), { actual: async () => { const r = await fetch(`${gql}?query=${encodeURIComponent('{ stock(sku: "A") }')}`); return { status: r.status, ...(await r.json()) }; } });
const introspect = async () => { const r = await fetch(gql, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ query: '{ __schema { queryType { name } } }' }) }); return JSON.parse(await r.text()).data; };
await check('G-13', 'introspection으로 스키마를 알려 준다', { __schema: { queryType: { name: 'Query' } } }, { actual: introspect });
await check('G-14', 'fragment 안의 inline fragment 필드를 남긴다', ok({ page: { id: 'p1', sections: [{ __typename: 'HeroBannerSection', id: 's1', altText: 'Sale', action: { url: '/sale' } }] } }), {
  actual: q('query { page(slug: "home") { ...P } } fragment P on Page { id sections { __typename id ... on HeroBannerSection { altText action { ... on NavigateAction { url } } } } }'),
});

// gRPC
const { commerce } = grpc.loadPackageDefinition(loadSync(here('fixtures/stock.proto').pathname, { keepCase: true, enums: String }));
const client = new commerce.stock.v1.StockService(GRPC, grpc.credentials.createInsecure());
const call = (method, input) => () => new Promise((done) => {
  const out = (e, value) => done(e ? { code: grpc.status[e.code] } : value);
  if (method === 'Watch') client.Watch(input, { deadline: Date.now() + 5000 }).on('data', (d) => out(null, d)).on('error', out);
  else client[method](input, { deadline: Date.now() + 5000 }, out);
});
const stock = (sku_id, quantity, state, tags) => ({ sku_id, ...(quantity && { quantity }), state, ...(tags && { tags }) });
const first = stock('SKU-1', 7, 'STATE_AVAILABLE', ['fast']);
await check('P-1', 'unary 호출에 예시로 답한다', first, { actual: call('GetStock', { sku: 'SKU-1', warehouse: 'W1' }) });
await check('P-2', '입력 값으로 예시를 고른다', stock('SKU-2', 0, 'STATE_SOLD_OUT'), { actual: call('GetStock', { sku: 'SKU-2', warehouse: 'W1' }) });
await check('P-3', '맞는 예시가 없으면 첫 예시로 답한다', first, { actual: call('GetStock', { sku: 'SKU-9', warehouse: 'W1' }) });
await check('P-4', '이름에 _가 있는 필드로도 예시를 고른다', stock('SKU-1', 5, 'STATE_AVAILABLE'), {
  actual: call('Reserve', { sku_id: 'SKU-1', quantity: 2 })
});
await check('P-5', 'streaming 호출은 NOT_FOUND', { code: 'NOT_FOUND' }, { actual: call('Watch', { sku: 'SKU-1' }) });
client.close();

const reflection = grpc.loadPackageDefinition(loadSync(new URL('../node_modules/@grpc/reflection/build/proto/grpc/reflection/v1/reflection.proto', import.meta.url).pathname)).grpc.reflection.v1;
const listServices = () => new Promise((done) => {
  const stub = new reflection.ServerReflection(GRPC, grpc.credentials.createInsecure());
  const stream = stub.ServerReflectionInfo({ deadline: Date.now() + 5000 });
  stream.on('data', (d) => { done((d.listServicesResponse?.service ?? []).map((s) => s.name).includes('commerce.stock.v1.StockService')); stream.end(); stub.close(); });
  stream.on('error', (e) => done(e.message));
  stream.write({ listServices: '*' });
});
await check('P-6', 'reflection으로 서비스 목록을 알려 준다', true, { actual: listServices });

// Kafka 이벤트
const kafka = new Kafka({ clientId: 'acceptance', brokers: BROKERS.split(','), logLevel: logLevel.NOTHING, sasl: { mechanism: 'plain', username: 'admin', password: process.env.KAFKA_PASSWORD ?? 'temp-admin-kafka' } });
const TOPIC = 'OrderEvents-1.0.0-publishOrderConfirmed';
const admin = kafka.admin();
await admin.connect();
await admin.createTopics({ topics: [{ topic: TOPIC }] });
await admin.disconnect();
const seen = [];
const consumer = kafka.consumer({ groupId: `acceptance-${process.pid}-${Date.now()}` });
await consumer.connect();
await consumer.subscribe({ topic: TOPIC, fromBeginning: false });
await consumer.run({ eachMessage: async ({ message }) => { seen.push({ key: String(message.key), value: String(message.value), type: String(message.headers?.ce_type), at: Date.now() }); } });
await new Promise((r) => setTimeout(r, 15_000));
await consumer.disconnect();
const first1 = seen.filter((m) => m.value.includes('O-1'));
await check('E-1', '토픽 {제목}-{버전}-{operation}에 메시지를 보낸다', true, { actual: async () => seen.length > 0 });
await check('E-2', '예시마다 payload를 JSON으로 보낸다', ['{"orderId":"O-1","amount":1000}', '{"orderId":"O-2","amount":2500}'], { actual: async () => [...new Set(seen.map((m) => m.value))].sort() });
await check('E-3', '예시의 header를 보낸다', ['order.confirmed'], { actual: async () => [...new Set(seen.map((m) => m.type))] });
await check('E-4', 'key는 보낸 시각(밀리초)이다', true, { actual: async () => seen.length > 0 && seen.every((m) => /^\d{13}$/.test(m.key)) });
await check('E-5', '약 3초 간격으로 다시 보낸다', true, { actual: async () => first1.length >= 3 && first1.slice(1).every((m, i) => Math.abs(m.at - first1[i].at - 3000) < 1500) });

// 예시의 템플릿 값과 operation마다의 발행 간격
const SHIPPED = 'OrderEvents-1.0.0-publishOrderShipped', AUDIT = 'acceptance.order.audit.v1';
const topics = kafka.admin();
await topics.connect();
await topics.createTopics({ topics: [{ topic: SHIPPED }, { topic: AUDIT }] });
await topics.disconnect();
const shipped = [];
const slow = kafka.consumer({ groupId: `acceptance-slow-${process.pid}-${Date.now()}` });
await slow.connect();
await slow.subscribe({ topic: SHIPPED, fromBeginning: false });
await slow.run({ eachMessage: async ({ message }) => { shipped.push({ value: JSON.parse(String(message.value)), at: Date.now() }); } });
await new Promise((r) => setTimeout(r, 25_000));
await slow.disconnect();
await check('E-10', '예시의 {{ 함수() }}를 보낼 때마다 새 값으로 바꾼다', true, { actual: async () => shipped.length >= 2 && new Set(shipped.map((m) => m.value.id)).size === shipped.length
  && shipped.every(({ value }) => /^[0-9a-f-]{36}$/.test(value.id) && /^[1-5]$/.test(value.box) && /^at \d{4}$/.test(value.note)) });
await check('E-11', 'x-mock-frequency(초)마다 발행한다', true, { actual: async () => shipped.length >= 2 && shipped.slice(1).every((m, i) => Math.abs(m.at - shipped[i].at - 10_000) < 2000) });

// 서비스 계정으로 모의 이벤트를 받는다. examples/commerce/tools/run-mock.sh가 준 권한과 ojak mock이 등록한 이벤트가 있어야 한다.
const asService = (name) => new Kafka({ clientId: 'acceptance', brokers: BROKERS.split(','), logLevel: logLevel.NOTHING, sasl: { mechanism: 'plain', username: name, password: `temp-${name}-kafka` } });
const SUBSCRIBED = 'orderevents-1.0.0-publishOrderConfirmed', OTHER = 'memberevents-1.0.0-publishMemberRegistered';
/** 새 메시지가 오면 true, 제한 시간이 지나면 false. 권한이 없으면 오류 이름을 돌려준다. */
async function receive(client, groupId, topic, ms = 30_000) {
  const consumer = client.consumer({ groupId, retry: { retries: 1 } });
  try {
    await consumer.connect();
    await consumer.subscribe({ topic, fromBeginning: false });
    let got;
    const first = new Promise((done) => { got = done; });
    await consumer.run({ eachMessage: async () => got(true) });
    let timer;
    return await Promise.race([first, new Promise((done) => { timer = setTimeout(done, ms, false); })]).finally(() => clearTimeout(timer));
  } catch (e) {
    return e.type ?? e.cause?.type ?? e.message;
  } finally {
    await consumer.disconnect();
  }
}
const sendAs = async (client, topic) => {
  const producer = client.producer({ retry: { retries: 1 } });
  try { await producer.connect(); await producer.send({ topic, messages: [{ value: 'x' }] }); return 'SENT'; } catch (e) { return e.type ?? e.cause?.type ?? e.message; } finally { await producer.disconnect(); }
};
await check('E-6', '서비스 계정이 구독하는 이벤트의 모의 메시지를 받는다', true, { actual: () => receive(asService('cart'), 'cart', SUBSCRIBED) });
await check('E-7', '서비스 계정은 구독하지 않는 모의 토픽을 읽지 못한다', 'TOPIC_AUTHORIZATION_FAILED', { actual: () => receive(asService('cart'), 'cart', OTHER, 10_000) });
await check('E-8', '서비스 계정은 모의 토픽에 쓰지 못한다', 'TOPIC_AUTHORIZATION_FAILED', { actual: () => sendAs(asService('cart'), SUBSCRIBED) });
await check('E-9', '모의 토픽이 지워지면 다시 만들어 발행한다', true, { actual: async () => {
  const admin = kafka.admin();
  await admin.connect();
  await admin.deleteTopics({ topics: [TOPIC] });
  for (let i = 0; i < 60 && !(await admin.listTopics()).includes(TOPIC); i++) await new Promise((r) => setTimeout(r, 1000));
  const back = (await admin.listTopics()).includes(TOPIC);
  await admin.disconnect();
  return back && receive(kafka, `acceptance-again-${process.pid}-${Date.now()}`, TOPIC);
} });

// REST 모의 응답과 계약 시험: 기록해 둔 결과(golden/)와 같아야 한다. 먼저 ojak mock으로 REST 모의를 등록해 둔다.
const run = (script) => execFileSync(process.execPath, [here(`../compare/${script}`).pathname], { env: { ...process.env, MOCK_SERVER_URL: HTTP }, encoding: 'utf8', timeout: 180_000 })
  .trim().split('\n').filter((l) => l.startsWith('{')).map((l) => JSON.parse(l));
const rest = {
  'rest-mock': run('mock.mjs').map(({ name, status, origin, body }) => ({ name, status, origin, body: status < 300 ? body : null })),
  'rest-contract': run('contract.mjs').map(({ name, success, request, error }) => ({ name, success, request: request && { ...request }, error })),
};
for (const [name, lines] of Object.entries(rest)) {
  const file = here(`golden/${name}.json`);
  if (process.argv.includes('--record')) { mkdirSync(here('golden/'), { recursive: true }); writeFileSync(file, `${JSON.stringify(lines, null, 1)}\n`); }
  const golden = JSON.parse(readFileSync(file, 'utf8'));
  for (const [i, line] of golden.entries()) {
    await check(`${name === 'rest-mock' ? 'R' : 'C'}-${i + 1}`, line.name, line, { actual: async () => JSON.parse(JSON.stringify(lines[i])) });
  }
}

// seopdari만 확인하는 조건: 권한과 입력 검사
const auth = { authorization: `Bearer ${await token()}` };
const status = async (path, init = {}) => (await fetch(`${HTTP}${path}`, init)).status;
const put = (spec) => status('/api/mocks/acceptance-openapi', { method: 'PUT', headers: auth, body: JSON.stringify(spec) });
const spec = (more, version = '1.0.0') => ({ openapi: '3.1.0', info: { title: 'Acceptance', version }, paths: { '/a': { get: { responses: { 200: { description: 'ok' } } } } }, ...more });
await check('S-1', '토큰 없이 등록하면 401', 401, { actual: () => status('/api/mocks/x', { method: 'PUT', body: '{}' }) });
await check('S-2', '2xx 응답이 없는 스펙은 400', 400, { actual: () => put(spec({ paths: { '/a': { get: { responses: {} } } } })) });
await check('S-3', '버전에 ":"가 있으면 400', 400, { actual: () => put(spec({}, '1:2')) });
await check('S-4', '붙어 있는 경로 인자는 400', 400, { actual: () => put(spec({ paths: { '/{a}{b}': { get: { responses: { 200: {} } } } } })) });
await check('S-5', '"//" 경로에 500을 내지 않는다', 403, { actual: () => new Promise((done) => http.get(`${HTTP}//`, (r) => done(r.resume().statusCode))) });
const test = (more) => status('/api/tests', { method: 'POST', headers: auth, body: JSON.stringify({ serviceId: 'Acceptance:1.0.0', testEndpoint: 'http://localhost:1', ...more }) });
await check('S-6', '시험 주소에 비밀번호나 query를 받지 않는다', [400, 400], { actual: async () => { await put(spec()); return [await test({ testEndpoint: 'http://u:p@localhost:1' }), await test({ testEndpoint: 'http://localhost:1?key=x' })]; } });
await check('S-7', '형식이 틀린 operationsHeaders는 400', [400, 400], { actual: async () => [await test({ operationsHeaders: null }), await test({ operationsHeaders: { 'GET /a': 1 } })] });
await check('S-8', '오래 걸리는 pattern이 있어도 서버가 답하고, 시험은 실패로 끝난다', { live: 200, success: false }, { actual: async () => {
  const target = http.createServer((req, res) => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(`${'a'.repeat(40)}!`)));
  await new Promise((r) => target.listen(0, '0.0.0.0', r));
  await put(spec({ paths: { '/a': { get: { responses: { 200: { content: { 'application/json': { schema: { type: 'string', pattern: '^(a+)+$' } } } } } } } } }, '2.0.0'));
  const started = await (await fetch(`${HTTP}/api/tests`, { method: 'POST', headers: auth, body: JSON.stringify({ serviceId: 'Acceptance:2.0.0', testEndpoint: `http://host.docker.internal:${target.address().port}` }) })).json();
  await new Promise((r) => setTimeout(r, 500));
  const live = await status('/-/live', { signal: AbortSignal.timeout(1000) });
  await new Promise((r) => setTimeout(r, 3000));
  const done = await (await fetch(`${HTTP}/api/tests/${started.id}`, { headers: auth })).json();
  target.close();
  return { live, success: done.success };
} });
await check('S-9', '제안 계정은 산출물을 올릴 수 없다', 403, { actual: async () => {
  const before = [process.env.OJAK_CLIENT_ID, process.env.OJAK_CLIENT_SECRET];
  Object.assign(process.env, { OJAK_CLIENT_ID: 'ojak-ci-propose', OJAK_CLIENT_SECRET: process.env.PROPOSE_SECRET ?? 'ojak-ci-propose-temp-secret' });
  try { return (await upload('stock.proto')).status; } finally { [process.env.OJAK_CLIENT_ID, process.env.OJAK_CLIENT_SECRET] = [before[0] ?? 'ojak-ci', before[1] ?? 'ojak-ci-temp-secret']; }
} });

await check('S-10', '자신을 참조하는 스펙과 NUL 문자가 있는 스펙은 400', [400, 400], { actual: async () => {
  const send = async (body) => status('/api/mocks/acceptance-openapi', { method: 'PUT', headers: auth, body });
  return [await send('openapi: 3.1.0\ninfo: {title: Acceptance, version: 9.0.0}\npaths: &p\n  /a: {get: {responses: {200: {x: *p}}}}\n'), await put(spec({ 'x-note': 'a\u0000' }))];
} });
await check('S-11', '동시에 실행하는 시험은 4개까지다', [201, 201, 201, 201, 429], { actual: async () => {
  const slow = http.createServer((req, res) => setTimeout(() => res.end(), 2000));
  await new Promise((r) => slow.listen(0, '0.0.0.0', r));
  await put(spec());
  const out = [];
  for (let i = 0; i < 5; i++) out.push(await test({ testEndpoint: `http://host.docker.internal:${slow.address().port}` }));
  await new Promise((r) => setTimeout(r, 4000));
  slow.close();
  return out;
} });
await check('S-12', '시험 기록은 API마다 100개까지 남긴다', true, { actual: async () => {
  await put(spec({}, '3.0.0'));
  for (let i = 0; i < 105; i++) {
    let code;
    while ((code = await test({ serviceId: 'Acceptance:3.0.0' })) === 429) await new Promise((r) => setTimeout(r, 100));
    assert.equal(code, 201);
  }
  await new Promise((r) => setTimeout(r, 2000));
  const list = await (await fetch(`${HTTP}/api/tests/service/Acceptance:3.0.0?size=100&page=1`, { headers: auth })).json();
  return list.length === 0;
} });

const bomb = `{ __schema { types { ...T0 } } } ${Array.from({ length: 11 }, (_, i) => `fragment T${i} on __Type { fields { type { ...T${i + 1} ofType { ...T${i + 1} } } } }`).join(' ')} fragment T11 on __Type { name }`;
await check('S-13', '깊게 중첩한 introspection은 400이고 서버는 계속 답한다', [400, 200], { actual: async () => [(await ask({ query: bomb })).status, await status('/-/live')] });
const send = async (text, main = true) => { const body = new FormData(); body.set('file', new Blob([text]), 'a'); return status(`/api/artifact/upload?mainArtifact=${main}`, { method: 'POST', headers: auth, body }); };
const proto = (pkg, fields) => `syntax = "proto3";\npackage ${pkg};\nservice A { rpc Get(In) returns (In); }\nmessage In { ${fields} }\n`;
await check('S-14', '없는 타입을 쓰거나 다른 산출물과 같은 이름을 정의한 proto는 400', [400, 400], { actual: async () => [
  await send(proto('acceptance.bad.v1', 'Nothing x = 1;')),
  await send('syntax = "proto3";\npackage commerce.stock.v1;\nservice Other { rpc Get(Stock) returns (Stock); }\nmessage Stock { string a = 1; }\n'),
] });
await check('S-15', '읽을 수 없는 AsyncAPI와 예시는 400', [400, 400, 400], { actual: async () => [
  await send('asyncapi: 3.0.0\ninfo: {title: Bad, version: 1.0.0}\noperations: {x: null}\n'),
  await send('kind: APIExamples\nmetadata: {name: Display GraphQL, version: "1.0"}\noperations: null\n', false),
  await send('kind: APIExamples\nmetadata: {name: Display GraphQL, version: "1.0"}\noperations: {stock: null}\n', false),
] });
await check('S-16', '산출물을 지울 수 있다', [201, 204, 404], { actual: async () => {
  const id = encodeURIComponent('acceptance.gone.v1.A:v1');
  const del = () => status(`/api/artifact/${id}`, { method: 'DELETE', headers: auth });
  return [await send(proto('acceptance.gone.v1', 'string a = 1;')), await del(), await del()];
} });
await check('S-17', '모의 서버의 Kafka 계정은 실제 토픽에 쓸 수 없다', 'TOPIC_AUTHORIZATION_FAILED', { actual: async () => {
  const out = execFileSync('docker', ['exec', '-i', process.env.SEOPDARI_CONTAINER ?? 'commerce-msa-seopdari-1', '/nodejs/bin/node', '--input-type=module', '-e', `
    import { Kafka, logLevel } from 'kafkajs';
    const p = new Kafka({ brokers: [process.env.KAFKA_BROKERS], logLevel: logLevel.NOTHING, sasl: { mechanism: 'plain', username: process.env.KAFKA_USERNAME, password: process.env.KAFKA_PASSWORD } }).producer();
    await p.connect();
    try { await p.send({ topic: 'commerce.order.confirmed.v1', messages: [{ value: 'x' }] }); console.log('SENT'); } catch (e) { console.log(e.type ?? e.cause?.type ?? e.message); }
    await p.disconnect();`], { encoding: 'utf8', timeout: 60_000 });
  return out.trim().split('\n').at(-1);
} });

// REST 응답의 템플릿 값
await check('S-18', '모의 응답의 템플릿 값과 요청 값을 바꾼다', { id: true, q: 'a"b', unknown: '{{ nothing() }}' }, { actual: async () => {
  const example = { id: '{{ uuid() }}', q: '{{ request.params[q] }}', unknown: '{{ nothing() }}' };
  await put(spec({ paths: { '/t': { get: { responses: { 200: { content: { 'application/json': { examples: { default: { value: example } } } } } } } } } }, '4.0.0'));
  const got = await (await fetch(`${HTTP}/rest/Acceptance/4.0.0/t?q=${encodeURIComponent('a"b')}`)).json();
  return { ...got, id: /^[0-9a-f-]{36}$/.test(got.id) };
} });

// 이벤트 계약 시험: 시험하는 동안 토픽에 들어온 메시지를 스키마와 비교한다.
const BROKER = process.env.TEST_BROKER ?? 'kafka:29093';
const eventTest = (endpoint) => fetch(`${HTTP}/api/tests`, { method: 'POST', headers: auth, body: JSON.stringify({ serviceId: 'Order Events:1.0.0', testEndpoint: endpoint, runnerType: 'ASYNC_API_SCHEMA', timeout: 8000 }) });
/** 시험이 도는 동안 같은 값을 보내고 결과를 받는다. */
async function tested(value) {
  const producer = kafka.producer();
  await producer.connect();
  const started = await (await eventTest(`kafka://${BROKER}/${AUDIT}`)).json();
  let done = started;
  for (let i = 0; i < 40 && done.inProgress; i++) {
    await producer.send({ topic: AUDIT, messages: [{ value }] });
    await new Promise((r) => setTimeout(r, 500));
    done = await (await fetch(`${HTTP}/api/tests/${started.id}`, { headers: auth })).json();
  }
  await producer.disconnect();
  return done;
}
await check('T-1', '스키마에 맞는 메시지는 통과', true, { actual: async () => (await tested('{"orderId":"O-1"}')).success });
await check('T-2', '스키마에 맞지 않는 메시지는 실패하고, 결과에 값을 남기지 않는다', { success: false, message: "/: required property 'orderId' not found", leaked: false }, { actual: async () => {
  const done = await tested('{"secret":"s3cr3t"}');
  return { success: done.success, message: done.testCaseResults[0].testStepResults[0].message, leaked: JSON.stringify(done).includes('s3cr3t') };
} });
await check('T-3', '메시지가 없으면 실패', false, { actual: async () => {
  const started = await (await eventTest(`kafka://${BROKER}/${AUDIT}`)).json();
  let done = started;
  for (let i = 0; i < 60 && done.inProgress; i++) { await new Promise((r) => setTimeout(r, 500)); done = await (await fetch(`${HTTP}/api/tests/${started.id}`, { headers: auth })).json(); }
  return done.inProgress ? 'in progress' : done.success;
} });
await check('T-4', '스펙에 없는 토픽과 다른 브로커는 400', [400, 400], { actual: async () => [(await eventTest(`kafka://${BROKER}/commerce.payment.captured.v1`)).status, (await eventTest(`kafka://other:9092/${AUDIT}`)).status] });

// ojak mock이 등록한 스펙에는 실제 토픽과 payload 스키마가 남아 있어야 한다. 모의 메시지를 실제 토픽에 옮겨 시험한다.
let sample;
const taker = kafka.consumer({ groupId: `acceptance-sample-${process.pid}-${Date.now()}` });
await taker.connect();
await taker.subscribe({ topic: SUBSCRIBED, fromBeginning: false });
const sampled = new Promise((done) => taker.run({ eachMessage: async ({ message }) => done(String(message.value)) }));
sample = await Promise.race([sampled, new Promise((done) => setTimeout(done, 30_000, '{}'))]);
await taker.disconnect();
async function registered(value) {
  const producer = kafka.producer();
  await producer.connect();
  const started = await (await fetch(`${HTTP}/api/tests`, { method: 'POST', headers: auth, body: JSON.stringify({ serviceId: 'order events:1.0.0', testEndpoint: `kafka://${BROKER}/commerce.order.confirmed.v1`, runnerType: 'ASYNC_API_SCHEMA', timeout: 8000 }) })).json();
  let done = started;
  for (let i = 0; i < 40 && done.inProgress; i++) {
    await producer.send({ topic: 'commerce.order.confirmed.v1', messages: [{ value }] });
    await new Promise((r) => setTimeout(r, 500));
    done = await (await fetch(`${HTTP}/api/tests/${started.id}`, { headers: auth })).json();
  }
  await producer.disconnect();
  return done.success;
}
await check('T-5', 'ojak mock으로 등록한 스펙으로 이벤트 계약 시험을 한다', [true, false], { actual: async () => [await registered(sample), await registered('{}')] });
// 시험용 메시지를 지운다. 남겨 두면 이 토픽을 처음부터 읽는 서비스가 받는다.
const cleaner = kafka.admin();
await cleaner.connect();
const offsets = await cleaner.fetchTopicOffsets('commerce.order.confirmed.v1');
await cleaner.deleteTopicRecords({ topic: 'commerce.order.confirmed.v1', partitions: offsets.map(({ partition, high }) => ({ partition, offset: high })) });
await cleaner.disconnect();

for (const r of results.filter((x) => !x.ok)) console.log('FAIL', r.id, r.title, '\n  got ', JSON.stringify(r.got).slice(0, 300), '\n  want', JSON.stringify(r.want).slice(0, 300));
console.log(`seopdari: ${results.filter((r) => r.ok).length}/${results.length} passed`);
process.exit(results.every((r) => r.ok) ? 0 : 1);
