// 모의 서버가 필요하다: examples/commerce/tools/run-mock.sh
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import http from 'node:http';
import { before, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const { loadCatalog } = await import('./support.js');
const { authHeader } = await import('../lib/auth.js');
const { policy } = await import('../lib/policy.js');
const { contractTest, importSpecs, URL_BASE } = await import('../lib/mocks.js');

const catalog = loadCatalog(), { values } = policy.contractTest;
let urls;
before(async () => { urls = await importSpecs(catalog, values); });

test('모의 서버: 등록된 API 16개가 스펙의 예시로 답한다', async () => {
  assert.equal(Object.keys(urls).length, 16);
  const product = await (await fetch(`${urls.catalog}/products/PRD-없는-상품`)).json();
  assert.equal(product.productId, 'PRD-1002');
  const removed = await fetch(`${urls.cart}/cart/items/SKU-1`, { method: 'DELETE', headers: { 'x-member-id': 'mem_1' } });
  assert.equal(removed.status, 204);
});

async function against(body, status = 200) {
  const server = http.createServer((_, res) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body)));
  await new Promise((r) => server.listen(0, '0.0.0.0', r));
  try {
    return await contractTest(catalog, 'inventory', { endpoint: `http://host.docker.internal:${server.address().port}/api/v1`, key: 'temp-display-key', operations: ['getAvailability'] });
  } finally { server.close(); }
}
test('계약 시험: 스펙대로 답하는 서비스는 통과한다', async () => assert.ok((await against({ items: [{ skuId: 'SKU-10023', available: 3 }] })).success));
test('계약 시험: 숫자를 문자열로 바꾼 서비스는 실패한다', async () => {
  const { success, cases } = await against({ items: [{ skuId: 'SKU-10023', available: '3' }] });
  assert.equal(success, false);
  assert.match(cases[0].messages.join(), /integer/);
});

test('계약 시험: 고객의 토큰은 그 토큰을 받는 API에만 보내고, 시험 기록에서 읽을 수 없다', async () => {
  const seen = [], server = http.createServer((req, res) => { seen.push(req.headers); res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ pointBalance: 1, couponCount: 0, orders: [] })); });
  await new Promise((r) => server.listen(0, '0.0.0.0', r));
  try {
    const { success, url } = await contractTest(catalog, 'storefront-bff', { endpoint: `http://host.docker.internal:${server.address().port}/api/v1`, key: 'temp-secret-key', operations: ['getMyPage'], tokenOf: async (scheme) => `token-for-${scheme}` });
    assert.ok(success);
    assert.deepEqual([seen[0].authorization, seen[0]['x-service-key']], ['Bearer token-for-customerToken', undefined]);
    const id = new URL(url).searchParams.get('test'), saved = await (await fetch(`${URL_BASE}/api/tests/${id}`, { headers: await authHeader() })).text();
    assert.ok(saved.includes(id) && !saved.includes('token-for-customerToken'));
  } finally { server.close(); }
});

test('계약 시험: 적은 값은 그 시험의 요청에만 넣고, 모의 서버의 예시는 바꾸지 않는다', async () => {
  const seen = [], server = http.createServer((req, res) => { seen.push(req.url); res.writeHead(404).end(); });
  await new Promise((r) => server.listen(0, '0.0.0.0', r));
  const run = (given) => contractTest(catalog, 'catalog', { endpoint: `http://host.docker.internal:${server.address().port}`, key: 'k', operations: ['getProduct'], values: given });
  try {
    await run({ productId: 'PRD 7/8' });
    await run({});
    assert.deepEqual(seen.map((url) => url.split('?')[0]), ['/products/PRD%207%2F8', `/products/${values.productId}`]);
    await assert.rejects(run({ productid: 'x' }), /The tested APIs have no such parameter: productid\. Did you mean productId\? Parameters: productId/);
  } finally { server.close(); }
  const { title, version } = catalog.docs.get('catalog-openapi').info;
  const wrong = await fetch(`${URL_BASE}/api/tests`, { method: 'POST', headers: { ...(await authHeader(URL_BASE)), 'content-type': 'application/json' }, body: JSON.stringify({ serviceId: `${title}:${version}`, testEndpoint: 'http://localhost:1', parameterValues: { productId: 1 } }) });
  assert.equal(wrong.status, 400);
});
test('계약 시험: 읽기 API가 없으면 데이터를 바꾸는 요청을 보내지 않고 멈춘다', async () => {
  const only = { get: () => ({ ...catalog.docs.get('payment-openapi'), paths: { '/refunds': { post: { operationId: 'refund', responses: {} } } } }) };
  await assert.rejects(contractTest({ docs: only }, 'payment', { endpoint: 'http://localhost:1', key: 'k' }), /payment has no GET API to test/);
  const { title, version } = catalog.docs.get('payment-openapi').info;
  const all = await fetch(`${URL_BASE}/api/tests`, { method: 'POST', headers: { ...(await authHeader(URL_BASE)), 'content-type': 'application/json' }, body: JSON.stringify({ serviceId: `${title}:${version}`, testEndpoint: 'http://localhost:1', filteredOperations: [] }) });
  assert.equal(all.status, 400);
});
test('계약 시험: 서비스에 연결하지 못하면 스펙과 다르다고 하지 않는다', async () => {
  const server = http.createServer(); await new Promise((r) => server.listen(0, r)); const { port } = server.address(); await new Promise((r) => server.close(r));
  await assert.rejects(contractTest(catalog, 'inventory', { endpoint: `http://127.0.0.1:${port}/api/v1`, key: 'k' }), (e) => e.kind === 'UPSTREAM_UNAVAILABLE' && /got no response from http:\/\/127\.0\.0\.1:\d+\/api\/v1\. .*ECONNREFUSED/.test(e.message));
  // 연결한 뒤에 끊는 서비스는 실행 중이므로 실패한 시험이다.
  const closing = http.createServer((req) => req.socket.destroy()); await new Promise((r) => closing.listen(0, r));
  try { assert.equal((await contractTest(catalog, 'inventory', { endpoint: `http://127.0.0.1:${closing.address().port}/api/v1`, key: 'k' })).success, false); } finally { closing.close(); }
});
test('브라우저 앱의 모의 서버 주소에는 개발 서버의 프록시 설정을 함께 알리고, 다른 서비스에는 알리지 않는다', () => {
  const list = (service) => spawnSync('node', [fileURLToPath(new URL('../ojak.js', import.meta.url)), 'mock', '--list', '--service', service], { cwd: fileURLToPath(new URL('../../examples/commerce/', import.meta.url)), encoding: 'utf8' });
  const web = list('web'), order = list('order');
  assert.match(web.stdout, /^STOREFRONT_BFF_URL=/m);
  assert.match(web.stderr, /Set settings\.baseUrl to '\/api' in src\/api\/http\.ts[\s\S]*target: 'http:\/\/localhost:8586\/rest\/[^']+', changeOrigin: true, rewrite: \(path\) => path\.replace\(\/\^\\\/api\/, ''\)/);
  assert.doesNotMatch(order.stderr, /proxy/);
});
