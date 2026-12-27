// 포털 서버를 실제 Apicurio에 붙여 화면, API, 갱신, 레지스트리 장애를 확인한다. 끊긴 레지스트리는 사이에 둔 중계 서버로 만든다.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { createServer, request as forward } from 'node:http';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import Ajv from 'ajv/dist/2020.js';
import formats from 'ajv-formats';
import { parse } from 'yaml';

const target = new URL(process.env.REGISTRY_URL ?? 'http://localhost:8070');
let down = true;
const relay = createServer((q, r) => {
  if (down) return q.socket.destroy();
  const next = forward(new URL(q.url, target), { method: q.method, headers: { ...q.headers, host: target.host } }, (a) => { r.writeHead(a.statusCode, a.headers); a.pipe(r); });
  next.on('error', () => r.destroy()); q.pipe(next);
});
await new Promise((done) => relay.listen(0, '127.0.0.1', done));
process.env.REGISTRY_URL = `http://127.0.0.1:${relay.address().port}`;
const { builtPortal, dropGroups, NO_PORTAL, registry, workspace } = await import('./support.js');
const { servePortal } = await import('../lib/portal-server.js');

const spec = parse(readFileSync(new URL('../portal/openapi.yaml', import.meta.url), 'utf8')), ajv = formats(new Ajv({ strict: false }));
ajv.addSchema(spec, 'spec');
let w, server, base;
const logs = [], get = (path, options) => fetch(`${base}${path}`, { redirect: 'manual', ...options });
const until = async (what, check) => { for (const end = Date.now() + 30_000; Date.now() < end; await new Promise((r) => setTimeout(r, 100))) if (await check()) return; assert.fail(`${what}: ${JSON.stringify(logs)}`); };
const sync = async () => (await get('/api/v1/sync')).json();

/** 답이 명세의 응답과 맞는지 보고 본문을 돌려준다. */
async function api(route, path = route, expected = 200) {
  const response = await get(`/api/v1${path}`), [type] = response.headers.get('content-type').split(';'), text = await response.text();
  assert.equal(response.status, expected, `${path} ${text.slice(0, 200)}`);
  if (expected !== 200) {
    assert.equal(type, 'application/problem+json');
    assert.ok(ajv.validate('spec#/components/schemas/Problem', JSON.parse(text)), path);
    return JSON.parse(text);
  }
  const { content } = spec.paths[route].get.responses[200];
  assert.ok(content[type], `${path} ${type}`);
  const body = type === 'application/json' ? JSON.parse(text) : text, key = ['paths', route, 'get', 'responses', '200', 'content', type, 'schema'].map((k) => encodeURIComponent(k.replaceAll('~', '~0').replaceAll('/', '~1'))).join('/');
  assert.ok(ajv.validate(`spec#/${key}`, body), `${path} ${ajv.errorsText()}`);
  return body;
}

before(async () => {
  if (NO_PORTAL) return;
  const dist = builtPortal();
  down = false;
  w = workspace();
  await registry.publish(w.catalog().contracts);
  w.edit('specs/openapi/point.yaml', 'paths:\n', "paths:\n  /drafts:\n    get: { operationId: listDrafts, summary: 초안 목록, responses: { '200': { description: 목록 } } }\n");
  w.edit('specs/openapi/point.overlay.yaml', 'actions:\n', "actions:\n  - target: $.paths['/drafts'].get\n    update: {x-draft: [order]}\n");
  await registry.propose(w.catalog().contracts.filter((c) => c.artifactId === 'point-openapi'), 'drafts');
  down = true;
  server = await servePortal({ port: 0, dist, about: fileURLToPath(new URL('../catalog.yaml', import.meta.url)), every: 300, log: (line) => logs.push(line) });
  base = `http://127.0.0.1:${server.port}`;
});
after(async () => { await server?.close(); down = false; if (!NO_PORTAL) await dropGroups(); w?.remove(); relay.close(); relay.closeAllConnections(); });
const on = { skip: NO_PORTAL };

test('레지스트리를 한 번 읽을 때까지 준비되지 않았다고 답하고, 읽은 뒤에 화면을 연다', on, async () => {
  assert.equal((await get('/healthz')).status, 503);
  const page = await get('/');
  assert.deepEqual([page.status, page.headers.get('retry-after')], [503, '3']);
  await api('/services', '/services', 503);
  assert.equal((await get('/signed-in.html')).status, 200);
  await until('실패를 기록', () => logs.some((l) => l.message === 'could not read the registry'));
  down = false;
  await until('준비', async () => (await get('/healthz')).status === 200);
});

test('API의 답은 모두 openapi.yaml과 맞는다', on, async () => {
  const [services, operations, events] = await Promise.all(['/services', '/operations', '/events'].map((p) => api(p).then((r) => r.items)));
  assert.ok(services.length > 10 && operations.length > 50 && events.length > 10);
  const details = await Promise.all(services.map((s) => api('/services/{serviceId}', `/services/${s.id}`)));
  await Promise.all([...operations.map((o) => api('/operations/{operationId}', `/operations/${o.id}`)), ...events.map((e) => api('/events/{topic}', `/events/${e.id}`))]);
  for (const contract of details.flatMap((s) => s.contracts)) {
    const { items: [{ version }] } = await api('/contracts/{contractId}/versions', `/contracts/${contract}/versions`);
    await api('/contracts/{contractId}/versions/{version}/content', `/contracts/${contract}/versions/${version}/content`);
  }
  for (const path of ['/relations', '/relations?kind=event', '/relations?service=order', '/gaps', '/sync', '/proposals']) await api(path.split('?')[0], path);
  const { items: [proposal] } = await api('/proposals');
  assert.deepEqual([proposal.name, proposal.contractId, proposal.merged, proposal.changes], ['drafts', 'point-openapi', false, [{ kind: 'added', id: 'listDrafts', summary: '초안 목록' }]]);
});

test('목록을 조건으로 고르고, 잘못된 조건과 없는 항목은 이유를 답한다', on, async () => {
  const orders = (await api('/operations', '/operations?service=order&kind=rest')).items;
  assert.ok(orders.length > 0 && orders.every((o) => o.service === 'order' && o.kind === 'rest'));
  const found = await api('/search', `/search?${new URLSearchParams({ q: '주문 취소', type: 'operation', limit: 1 })}`);
  assert.deepEqual([found.items.map((x) => x.id), found.total > 1], [['order.cancelOrder'], true]);
  const is = (field, value, comparison = 'EQUALS') => ({ field, comparison, value }), filter = (x) => `/search?${new URLSearchParams({ q: '주문', limit: 100, filter: JSON.stringify(x) })}`;
  const either = (await api('/search', filter({ operator: 'AND', conditions: [{ operator: 'OR', conditions: [is('type', 'event'), is('type', 'service')] }, is('team', '주문팀')] }))).items;
  assert.deepEqual([[...new Set(either.map((x) => x.type))].sort(), [...new Set(either.map((x) => x.team))]], [['event', 'service'], ['주문팀']]);
  assert.match((await api('', filter(is('owner', 'a')), 400)).title, /^filter\.field is one of these: type, team/);
  for (const [path, status] of [['/search?q=a&filter=%7B', 400], ['/operations?kind=soap', 400], ['/search', 400], ['/search?q=a&limit=0', 400], ['/services/%zz', 400], ['/services/none', 404], ['/contracts/none/versions', 404], ['/contracts/constructor/versions', 404], ['/contracts/constructor/versions/1/content', 404], ['/contracts/order-openapi/versions/999/content', 404], ['/none', 404]]) assert.ok((await api('', path, status)).title, path);
});

test('화면에 있는 포털 안의 링크는 모두 열린다', on, async () => {
  const seen = new Set(['/', '/map.json', '/search.json', '/llms.txt', '/map/', '/search/', '/health/']), queue = [...seen];
  for (let path; (path = queue.pop());) {
    const response = await get(path), text = await response.text();
    assert.equal(response.status, 200, path);
    if (!response.headers.get('content-type').startsWith('text/html')) continue;
    for (const [, link] of text.matchAll(/(?:href|src|data-summary)="(\/[^"#?]*)/g)) if (!link.startsWith('/-/') && !seen.has(link)) { seen.add(link); queue.push(link); }
  }
  assert.ok(seen.size > 100, `${seen.size}`);
});

test('목록의 요약은 페이지의 틀 없이 답하고, 없는 항목은 404다', on, async () => {
  for (const path of ['/apis/', '/events/', '/services/']) {
    const [, summary] = /data-summary="([^"]+)"/.exec(await (await get(path)).text()), response = await get(summary), text = await response.text();
    assert.equal(response.status, 200, summary);
    assert.match(text, /<h2[^>]* tabindex="-1"/, summary);
    assert.doesNotMatch(text, /<(?:html|body|header|nav|script)\b/, summary);
    assert.equal((await get(`/summary${path}none/`)).status, 404, path);
  }
});

test('서비스 페이지의 관련 서비스는 관계 API의 제공자, 사용자와 같다', on, async () => {
  const { items } = await api('/relations'), { items: services } = await api('/services');
  const named = (rows) => rows.toSorted().join();
  for (const { id } of services) {
    const text = await (await get(`/services/${id}/`)).text(), related = text.slice(text.indexOf('id="related"'));
    for (const [title, own, other] of [['Services that use this service', 'provider', 'consumer'], ['Services this service uses', 'consumer', 'provider']]) {
      const [, table = ''] = new RegExp(`<caption[^>]*>${title}</caption>(.*?)</table>`, 's').exec(related) ?? [];
      const rows = table.split('<th scope="row"').slice(1).flatMap((row) => {
        const [service, ...uses] = [...row.matchAll(/href="([^"]+)"/g)].map(([, href]) => decodeURIComponent(href));
        return uses.map((use) => `${service.split('/')[2]} ${use.split('/').filter(Boolean).at(-1).replace('#', '')}`);
      });
      const expected = items.filter((r) => r[own] === id).map((r) => `${r[other]} ${r.kind === 'graphql' ? r.id.split('.').at(-1) : r.id}`);
      assert.equal(named(rows), named(expected), `${id} ${title}`);
    }
  }
});

test('API와 이벤트의 페이지는 제공하는 서비스를 제목 아래에, 사용하는 서비스를 표에 적는다', on, async () => {
  const { items } = await api('/relations');
  for (const [id, uses] of Map.groupBy(items.filter((r) => r.kind !== 'graphql'), (r) => r.id)) {
    const text = await (await get(`/${uses[0].kind === 'event' ? 'events' : 'apis'}/${id}/`)).text(), at = text.indexOf('id="users"');
    assert.ok(text.slice(0, at).includes(`href="/services/${uses[0].provider}/"`), `${id} ${uses[0].provider}`);
    const [, table] = /<caption[^>]*>.*?<\/caption>(.*?)<\/table>/s.exec(text.slice(at));
    assert.deepEqual([...table.matchAll(/href="\/services\/([^/]+)\/"/g)].map((m) => m[1]).sort(), uses.map((r) => r.consumer).sort(), id);
  }
});

test('고른 언어나 브라우저의 언어로 보여 주고, 맵의 데이터에는 화면의 글을 넣지 않는다', on, async () => {
  const lang = async (headers) => /<html lang="(\w+)"/.exec(await (await get('/apis/', { headers })).text())[1];
  assert.deepEqual([await lang({}), await lang({ 'accept-language': 'ko-KR,ko;q=0.9' }), await lang({ 'accept-language': 'ko', cookie: 'ojak-locale=en' })], ['en', 'ko', 'en']);
  const { source } = await (await get('/map.json')).json();
  assert.ok(source.messages.length > 50 && source.messages.every((m) => !m.facts && !m.head));
});

test('읽기만 받고, 바뀌지 않은 파일은 다시 보내지 않으며, 다른 이름으로 온 요청은 거절한다', on, async () => {
  assert.equal((await get('/', { method: 'POST' })).status, 405);
  const head = await get('/map.json', { method: 'HEAD' }), etag = head.headers.get('etag');
  assert.deepEqual([head.status, await head.text(), head.headers.get('cache-control')], [200, '', 'private, no-cache']);
  assert.equal((await get('/map.json', { headers: { 'if-none-match': etag } })).status, 304);
  for (const path of ['/none/', '/_image', '/..%2fserver/entry.mjs']) assert.equal((await get(path)).status, 404, path);
  const moved = await get('/apis');
  assert.deepEqual([moved.status, new URL(moved.headers.get('location'), base).pathname], [301, '/apis/']);
  const status = await new Promise((done) => forward(base, { headers: { host: 'evil.example' } }, (r) => { r.resume(); done(r.statusCode); }).end());
  assert.equal(status, 403);
});

test('새로 등록한 계약은 다시 실행하지 않아도 나온다', on, async () => {
  const before = await sync(), file = `${w.root}/specs/openapi/point.yaml`;
  writeFileSync(file, readFileSync(file, 'utf8').replace('초안 목록', '새 초안 목록'));
  await registry.publish(w.catalog().contracts.filter((c) => c.artifactId === 'point-openapi'));
  await until('갱신', async () => (await get('/api/v1/operations/point.listDrafts')).status === 200);
  assert.ok((await sync()).changedAt > before.changedAt);
  const page = await (await get('/apis/point.listDrafts/')).text();
  assert.match(page, /새 초안 목록/);
  // 구현하지 않은 API(x-draft)는 사용할 수 있다고 적지 않는다.
  assert.deepEqual([/Not implemented yet/.test(page), /Ready to use/.test(page), /Ready to use/.test(await (await get('/apis/order.getOrder/')).text())], [true, false, true]);
  assert.equal((await (await get('/search.json')).json()).items.find((x) => x.ref === 'point.listDrafts').draft, true);
  // 홈의 최근 변경은 새로 생긴 API를 변경 이력으로 잇는다. 처음 등록한 버전은 변경이 아니다.
  const recent = (await (await get('/')).text()).match(/<h2 id="recent">[^]*?<\/table>/)[0];
  assert.match(recent, /href="\/apis\/point\.listDrafts\/#changes"[^>]*>새 초안 목록<\/a>[^]*?Added/);
  assert.doesNotMatch(recent, /order\.getOrder/);
});

test('레지스트리가 끊기면 이전 사본을 보여 주며 알리고, 돌아오면 알림을 지운다', on, async () => {
  down = true;
  await until('끊김', async () => (await sync()).stale);
  const page = await get('/');
  assert.deepEqual([page.status, /The registry cannot be reached/.test(await page.text())], [200, true]);
  const count = logs.length;
  await new Promise((r) => setTimeout(r, 1000));
  assert.equal(logs.length, count, '같은 실패를 되풀이해 기록하지 않는다');
  down = false;
  await until('회복', async () => !(await sync()).stale);
  assert.doesNotMatch(await (await get('/')).text(), /The registry cannot be reached/);
});
