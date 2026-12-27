// MCP 서버를 실제 클라이언트로 부른다. 레지스트리가 떠 있고 계약과 prod 배포 기록이 있어야 한다.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';

// 등록된 계약과 배포 기록을 읽기만 하므로 새 그룹 대신 예시의 그룹을 쓴다. 로그인하지 않아도 되도록 support.js가 시험용 계정을 넣는다.
process.env.REGISTRY_GROUP = 'commerce';
await import('./support.js');
const { serveShared } = await import('../lib/mcp.js');

const file = (path) => fileURLToPath(new URL(path, import.meta.url));
const READ = ['search_contracts', 'get_contract', 'find_users', 'compare_versions', 'check_draft', 'list_proposals', 'call_mock'];
let local, old, shared, http;
const logged = [];
const client = (mode) => new Client({ name: 'test', version: '1' }, mode ? { versionNegotiation: { mode } } : undefined);
const stdio = () => new StdioClientTransport({ command: process.execPath, args: [file('../ojak.js'), 'mcp'], cwd: file('../..'), env: { ...process.env }, stderr: 'inherit' });
const call = async (c, name, args = {}) => { const r = await c.callTool({ name, arguments: args }); assert.ok(!r.isError, r.content?.[0]?.text); return r.structuredContent; };

before(async () => {
  http = await serveShared({ port: 0, log: (line) => logged.push(line) });
  local = client('auto'); await local.connect(stdio());
  old = client('legacy'); await old.connect(stdio());
  shared = client('auto'); await shared.connect(new StreamableHTTPClientTransport(new URL(`http://localhost:${http.address().port}/mcp`), { requestInit: { headers: { 'x-ojak-user': 'hong' } } }));
});
after(async () => { await Promise.all([local, old, shared].map((c) => c?.close())); http.closeAllConnections(); http.close(); });

test('공용 서버는 읽기 도구만 열고, 로컬 서버는 저장소 도구를 더한다', async () => {
  const names = async (c) => (await c.listTools()).tools;
  assert.deepEqual((await names(shared)).map((t) => t.name), READ);
  assert.deepEqual((await names(local)).map((t) => t.name), [...READ, 'check_impact', 'can_i_deploy', 'update_api', 'add_api']);
  assert.deepEqual((await names(local)).filter((t) => !t.annotations.readOnlyHint).map((t) => t.name), ['update_api', 'add_api']);
});
test('두 프로토콜 세대의 클라이언트가 같은 답을 받는다', async () => {
  assert.equal(local.getNegotiatedProtocolVersion(), '2026-07-28');
  assert.equal(shared.getNegotiatedProtocolVersion(), '2026-07-28');
  assert.equal(old.getNegotiatedProtocolVersion(), '2025-11-25');
  const found = await Promise.all([local, old, shared].map((c) => call(c, 'search_contracts', { query: '주문 취소' })));
  assert.ok(found[0].results.some((r) => r.name === 'cancelOrder'));
  assert.deepEqual(found[1], found[0]); assert.deepEqual(found[2], found[0]);
});
test('API 하나를 읽으면 그 API와 쓰는 스키마만 온다', async () => {
  const outline = await call(shared, 'get_contract', { id: 'order-openapi' });
  assert.ok(outline.operations.length > 3); assert.equal(outline.content, undefined);
  const one = await call(shared, 'get_contract', { id: 'order-openapi', operation: 'getOrder' });
  assert.match(one.content, /getOrder/); assert.doesNotMatch(one.content, /createOrder/);
  assert.match((await call(shared, 'get_contract', { id: 'display-graphql', operation: 'productPage' })).content, /productPage/);
});
test('이벤트를 바꾼 초안이 깨뜨리는 구독자를 알려 준다', async () => {
  const id = 'commerce.order.confirmed.v1', schema = JSON.parse(readFileSync(file(`../../examples/commerce/specs/json-schema/order.confirmed.v1.schema.json`), 'utf8'));
  assert.equal((await call(shared, 'check_draft', { id, content: JSON.stringify(schema) })).safe, true);
  delete schema.properties.orderId; schema.required = schema.required.filter((k) => k !== 'orderId');
  const r = await call(shared, 'check_draft', { id, content: JSON.stringify(schema) });
  assert.equal(r.safe, false); assert.ok(r.contracts[0].users.some((u) => u.breaks && u.service === 'wms'));
});
test('잘못된 입력은 고칠 방법이 있는 오류로 답한다', async () => {
  const wrong = async (name, args) => { const r = await shared.callTool({ name, arguments: args }); assert.equal(r.isError, true); return r.content[0].text; };
  assert.match(await wrong('get_contract', { id: 'order' }), /search_contracts/);
  assert.match(await wrong('check_draft', { id: 'nope', content: 'a: 1' }), /To check a new contract, give an ID such as <service>-openapi.*search_contracts/); // 별도 스레드에서 난 오류
  assert.match(await wrong('get_contract', { id: 'order-openapi', operation: 'nope' }), /has no such API/);
  assert.match(await wrong('check_draft', { id: 'order-openapi', content: ': : [' }), /./);
});
test('저장소의 변경 영향과 배포 가능 여부를 답한다', async () => {
  assert.equal((await call(local, 'check_impact')).safe, true);
  assert.equal((await call(local, 'can_i_deploy', { service: 'order' })).safe, true);
});
const NO_MOCK = !(await fetch(`${process.env.MOCK_SERVER_URL || 'http://localhost:8586'}/-/ready`).then((r) => r.ok, () => false)) && 'the mock server is not running: examples/commerce/tools/run-mock.sh';
test('모의 서버를 부른다', { skip: NO_MOCK }, async () => {
  const r = await call(shared, 'call_mock', { id: 'order-openapi', operation: 'getOrder', params: { orderId: 'o-1' } });
  assert.equal(r.status, 200); assert.equal(typeof r.body, 'object');
  const missing = await call(shared, 'call_mock', { id: 'order-openapi', operation: 'getOrder', params: { orderId: 'o-1' }, status: 404 });
  assert.deepEqual([missing.status, missing.body.status, missing.body.title], [404, 404, 'Not Found']);
  await assert.rejects(call(shared, 'call_mock', { id: 'order-openapi', operation: 'getOrder', params: { orderId: 'o-1' }, status: 418 }), /has no 418 response\. Responses in the spec: 200, 401, 404/);
});
test('문장으로 물어도 찾고, 일부만 맞으면 그렇다고 알린다', async () => {
  const find = (query) => call(shared, 'search_contracts', { query });
  const asked = await find('주문을 취소하는 API');
  assert.ok(!asked.partial && asked.results.some((r) => r.name === 'cancelOrder'));
  const some = await find('주문 우주선');
  assert.ok(some.partial && some.total > 0);
  assert.deepEqual(await find('우주선'), { total: 0, results: [] });
});
test('공용 서버는 누가 어떤 도구를 호출했는지 기록하고, 인자의 내용은 남기지 않는다', async () => {
  logged.length = 0;
  await call(shared, 'get_contract', { id: 'order-openapi' });
  await call(shared, 'search_contracts', { query: '비밀 검색어' });
  assert.deepEqual(logged.map(({ who, tool, id, ok }) => ({ who, tool, id, ok })), [{ who: 'hong', tool: 'get_contract', id: 'order-openapi', ok: true }, { who: 'hong', tool: 'search_contracts', id: undefined, ok: true }]);
  assert.ok(logged.every((l) => l.time && Number.isInteger(l.ms)));
  assert.doesNotMatch(JSON.stringify(logged), /비밀/);
});
test('큰 초안을 검사하는 동안에도 다른 요청에 답하고, 오래 걸리면 멈춘다', async () => {
  const wide = `openapi: 3.0.3\ninfo: { title: 큰 초안, version: 1.0.0 }\npaths: {}\ncomponents:\n  schemas:\n${Array.from({ length: 6500 }, (_, i) => `    S${i}: { type: string }`).join('\n')}\n`;
  const draft = shared.callTool({ name: 'check_draft', arguments: { id: 'search-openapi', content: wide } }).then((r) => { finished = true; return r; });
  let finished = false, slowest = 0;
  await new Promise((r) => setTimeout(r, 100));
  const second = await shared.callTool({ name: 'check_draft', arguments: { id: 'search-openapi', content: 'a: 1' } });
  assert.equal(finished, false);
  assert.match(second.content[0].text, /Another draft is being checked\. Send it again in \d+ second/);
  assert.deepEqual([second._meta['ojak/code'], second._meta['ojak/retryable']], ['BUSY', true]);
  assert.ok(second._meta['ojak/retryAfterSeconds'] >= 1);
  while (!finished) { const at = Date.now(); assert.equal((await fetch(`http://localhost:${http.address().port}/healthz`)).status, 200); slowest = Math.max(slowest, Date.now() - at); await new Promise((r) => setTimeout(r, 20)); }
  await draft;
  const malformed = await shared.callTool({ name: 'check_draft', arguments: { id: 'search-openapi', content: 'a: [' } });
  assert.deepEqual([malformed._meta['ojak/code'], malformed._meta['ojak/retryable'], 'ojak/retryAfterSeconds' in malformed._meta], ['INVALID_INPUT', false, false]);
  assert.ok(slowest < 1000, `상태 확인이 ${slowest}ms 걸렸습니다`);

  const { checkInWorker } = await import('../lib/draft-worker.js'), { openCatalog } = await import('../lib/catalog.js');
  await assert.rejects(checkInWorker(await openCatalog(), { id: 'search-openapi', content: wide }, 'kim', { ms: 50, heapMb: 256, all: 2, each: 1 }), /could not be checked within/);
  assert.ok((await checkInWorker(await openCatalog(), { id: 'order-openapi', content: readFileSync(file('../../examples/commerce/specs/openapi/search.yaml'), 'utf8') }, 'kim')).contracts); // 멈춘 뒤에는 다시 검사할 수 있다.
});
test('다른 출처의 브라우저 요청을 막는다', async () => {
  const r = await fetch(`http://localhost:${http.address().port}/mcp`, { method: 'POST', headers: { origin: 'https://evil.example', 'content-type': 'application/json' }, body: '{}' });
  assert.equal(r.status, 403);
});

test('compare_versions는 REST API의 버전도 비교하고, 없는 환경은 알린다', async () => {
  assert.deepEqual(await call(shared, 'compare_versions', { id: 'order-openapi', from: '1', to: '1' }), { id: 'order-openapi', from: '1', to: '1', safe: true, problems: [] });
  const wrong = await shared.callTool({ name: 'find_users', arguments: { id: 'order-openapi', env: 'prdo' } });
  assert.match(wrong.content[0].text, /Available environments/);
});
test('모르는 인자는 무시하지 않고 쓸 수 있는 인자를 알려 준다', async () => {
  const r = await shared.callTool({ name: 'search_contracts', arguments: { qurey: '취소' } });
  assert.equal(r.isError, true);
  assert.match(r.content[0].text, /qurey.*query, anyOf, kind, owner, caller, limit, offset, outline/);
});
test('오류 결과에는 코드와 다시 시도할 수 있는지를 함께 준다', async () => {
  const meta = async (name, args) => Object.fromEntries(Object.entries((await shared.callTool({ name, arguments: args }))._meta).filter(([k]) => k.startsWith('ojak/')));
  assert.deepEqual(await meta('get_contract', { id: 'order' }), { 'ojak/code': 'NOT_FOUND', 'ojak/retryable': false });
  const broken = await shared.callTool({ name: 'check_draft', arguments: { id: 'order-openapi', content: '{{{' } });
  assert.match(broken.content[0].text, /Cannot read the draft/);
  assert.equal(broken._meta['ojak/code'], 'INVALID_INPUT');
});
// 도구 이름과 입출력 항목이 바뀌면 에이전트의 사용법이 깨진다. 일부러 바꿀 때만 이 목록을 고친다.
test('도구의 이름, 입력과 출력 항목, 설명', async () => {
  const { tools } = await local.listTools(), keys = (schema) => Object.keys(schema.properties ?? {}).sort().join(' ');
  assert.deepEqual(Object.fromEntries(tools.map((t) => [t.name, [keys(t.inputSchema), keys(t.outputSchema)]])), {
    search_contracts: ['anyOf caller kind limit offset outline owner query', 'contracts groups partial results total'],
    get_contract: ['caller fields id items operation version', 'content format id items kind next operations owner proposal publisher subscribers version'],
    find_users: ['env fields id operation', 'allowedCallers env id notReading owner users'],
    compare_versions: ['caller from id to', 'from id meaningChanges meaningUnchecked problems safe to'],
    check_draft: ['content env id', 'contracts env safe'],
    list_proposals: ['', 'proposals'],
    call_mock: ['body id operation params proposal status', 'body request status'],
    check_impact: ['env', 'contracts env safe'],
    can_i_deploy: ['env service', 'allowed checked contracts env safe service verdict'],
    update_api: ['proposal service', 'changed files notes receive send'],
    add_api: ['fields operations proposal service target', 'added files notes receive removedFields send'],
  });
  for (const t of tools) {
    assert.equal(t.inputSchema.additionalProperties, false, t.name);
    for (const [name, p] of Object.entries(t.inputSchema.properties ?? {})) assert.ok(p.description, `${t.name}.${name}에 설명이 없음`);
  }
});


test('CLI의 search --json과 search_contracts는 같은 조건에 같은 결과를 준다', async () => {
  for (const [args, line] of [
    [{ query: '주문 취소' }, ['주문', '취소']], [{ anyOf: [['재고', 'stock'], ['푸시']], caller: 'order' }, ['--any', '재고,stock', '--any', '푸시', '--caller', 'order']],
    [{ kind: 'rest', offset: 3, limit: 4 }, ['--kind', 'rest', '--offset', '3', '--limit', '4']], [{ outline: true, owner: 'catalog' }, ['--outline', '--owner', 'catalog']],
  ]) {
    const cli = spawnSync('node', [fileURLToPath(new URL('../ojak.js', import.meta.url)), 'search', ...line, '--json'], { encoding: 'utf8', env: process.env });
    assert.equal(cli.status, 0, cli.stderr);
    assert.deepEqual(JSON.parse(cli.stdout), await call(local, 'search_contracts', args), JSON.stringify(args));
  }
});
test('여러 계약을 한 번에 읽으면 하나씩 읽은 것과 같고, caller를 주면 다음 할 일이 붙는다', async () => {
  const items = [{ id: 'catalog-openapi', operation: 'batchGetSkus', fields: ['items[].imageUrl'] }, { id: 'commerce.order.confirmed.v1' }];
  const many = await call(local, 'get_contract', { items, caller: 'order' });
  assert.deepEqual(many.items, await Promise.all(items.map((i) => call(local, 'get_contract', { ...i, caller: 'order' }))));
  assert.match(many.items[0].next.command, /^ojak add catalog-api --service order /);
  assert.equal(many.items[0].next.add_api.service, 'order');
});
test('plan_feature는 AGENTS.md와 같은 절차를 돌려준다', async () => {
  const { messages } = await local.getPrompt({ name: 'plan_feature', arguments: { feature: '재입고 알림', service: 'notification' } });
  assert.ok(messages[0].content.text.includes((await import('../lib/rules.js')).procedure()));
});
test('M-1, M-7: 설명만 바꾼 초안은 구조는 안전하고, 그 필드를 쓰는 서비스를 알려 준다', async () => {
  const source = readFileSync(fileURLToPath(new URL('../../examples/commerce/specs/openapi/catalog.yaml', import.meta.url)), 'utf8');
  const content = source.replace('직매입 상품이면 없다.', '직매입 상품이면 PLATFORM이다.');
  const checked = await call(local, 'check_draft', { id: 'catalog-openapi', content });
  const [contract] = checked.contracts, [change] = contract.meaningChanges;
  assert.ok(checked.safe);
  assert.deepEqual(contract.users.filter((u) => u.meaningChanges?.includes(change.key)).map((u) => u.service), ['cart', 'order']);
  const { messages } = await local.getPrompt({ name: 'review_meaning', arguments: {} });
  assert.ok(messages[0].content.text.includes('passes-on'));
});
test('A-13: 등록되지 않은 새 계약도 check_draft가 검사하고, ojak lint가 거절하는 초안은 같은 규칙을 알려 준다', async () => {
  const draft = (extra) => `openapi: 3.0.3\ninfo:\n  title: Gift API\n  version: 1.0.0\n${extra}servers: [{url: http://localhost:8099/api/v1}]\npaths:\n  /gifts:\n    get:\n      operationId: listGifts\n      summary: list\n      responses: {"200": {description: ok}}\n`;
  const fresh = await call(local, 'check_draft', { id: 'backoffice-openapi', content: draft('  contact: {name: team}\n') });
  assert.deepEqual([fresh.contracts[0].isNew, fresh.contracts[0].ruleViolations, fresh.safe], [true, undefined, true]);
  const bad = await call(local, 'check_draft', { id: 'backoffice-openapi', content: draft('') });
  assert.ok(!bad.safe);
  assert.ok(bad.contracts[0].ruleViolations.some((v) => v.rule === 'owner-team'));
});
test('명령줄처럼 catalog-api로 적은 계약도 읽는다', async () => {
  assert.equal((await call(local, 'get_contract', { id: 'catalog-api' })).id, 'catalog-openapi');
  assert.match(JSON.stringify(await call(local, 'get_contract', { items: [{ id: 'catalog-api', operation: 'getProduct' }] })), /"id":"catalog-openapi"/);
});
