// conflicts/의 변경분과 안전한 변경을 실제 Apicurio에 비춰 본다.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { after, afterEach, before, beforeEach, test } from 'node:test';
import { dropGroups, registry, workspace } from './support.js';

let w;
before(async () => { const start = workspace(); await registry.publish(start.catalog().contracts); start.remove(); });
after(() => dropGroups());
beforeEach(() => { w = workspace(); });
afterEach(() => w.remove());
const check = () => registry.check(w.catalog().contracts);

test('변경이 없으면 통과하고 새 버전도 만들지 않는다', async () => {
  assert.deepEqual(await check(), []);
  assert.equal((await registry.publish(w.catalog().contracts)).unchanged, 54);
});

const BLOCKED = {
  '01': ['commerce.order.confirmed.v1', ['cart', 'inventory', 'notification', 'point', 'promotion', 'wms']],
  '02': ['wms-openapi', ['backoffice', 'claim', 'terminal']],
  '03': ['display-graphql', []],
  '04': ['commerce.claim.return-approved.v1', ['notification', 'order', 'shipping', 'wms']],
  '05': ['order-asyncapi', []],
};
for (const [number, [artifactId, affected]] of Object.entries(BLOCKED)) {
  test(`충돌 ${number}: 막고, 영향을 받는 서비스를 알려 준다`, async () => {
    w.conflict(number);
    const { contracts } = w.catalog();
    assert.deepEqual((await check()).map((r) => r.artifactId), [artifactId]);
    assert.deepEqual(registry.consumers(contracts.find((c) => c.artifactId === artifactId), contracts), affected);
  });
}
test('충돌 06: 뜻만 바뀐 변경은 찾지 못한다', async () => { w.conflict('06'); assert.deepEqual(await check(), []); });

const STOCK = 'specs/proto/commerce/wms/v1/stock_adjusted.proto';
const SAFE = {
  'JSON 이벤트에 선택 필드 추가': ['specs/json-schema/order.confirmed.v1.schema.json', '"confirmedAt": {', '"note": { "type": "string" },\n    "confirmedAt": {'],
  'Protobuf 이벤트에 필드 추가': [STOCK, 'int32 quantity_delta = 2;', 'int32 quantity_delta = 2;\n  string note = 9;'],
  'GraphQL 필드 추가': ['specs/graphql/display.graphql', '  soldOut: Boolean!\n', '  soldOut: Boolean!\n  brand: String\n'],
};
for (const [name, change] of Object.entries(SAFE)) test(`안전한 변경: ${name}`, async () => { w.edit(...change); assert.deepEqual(await check(), []); });
test('다른 저장소가 등록한 계약의 초안도 같은 기준으로 확인한다', async () => {
  const { contracts, stale } = await registry.registered(), local = w.catalog().contracts;
  assert.deepEqual([stale, contracts.map((c) => c.artifactId).sort()], [false, local.map((c) => c.artifactId).sort()]);
  const draft = async (id, change) => { const c = contracts.find((x) => x.artifactId === id); return registry.check(contracts, [{ ...c, content: change(c.content) }]); };
  const note = (text) => { const s = JSON.parse(text); s.properties.note = { type: 'string' }; return JSON.stringify(s); };
  assert.deepEqual(await draft('commerce.order.confirmed.v1', note), []);
  assert.deepEqual(await draft('search-openapi', (t) => t.replace(/title: .*/, 'title: 검색')), []);
  assert.deepEqual(await draft('display-graphql', (t) => `${t}\ntype Note { text: String }\n`), []);
  assert.deepEqual(await draft('commerce.wms.stock-adjusted.v1', (t) => t.replace(/\}\s*$/, '  string note = 99;\n}\n')), []);
  const [broken] = await draft('commerce.order.confirmed.v1', (t) => { const s = JSON.parse(t); delete s.properties.orderId; s.required = s.required.filter((k) => k !== 'orderId'); return JSON.stringify(s); });
  assert.equal(broken.artifactId, 'commerce.order.confirmed.v1');
  // 형식이 잘못된 초안은 규칙 위반이고, 잘못 보낸 요청은 규칙 위반이 아니다.
  // info만 지우면 호환성 규칙에는 걸리지 않고 문법 규칙만 위반한다.
  assert.match((await draft('search-openapi', (t) => t.replace(/^info:\n(?:[ \t]+.*\n)+/m, '')))[0].reason, /not semantically valid/);
  const search = contracts.find((c) => c.artifactId === 'search-openapi');
  await assert.rejects(registry.check(contracts, [{ ...search, content: `${search.content}\n# 변경`, contentType: undefined }]), /contentType/);
});
test('Protobuf 필드 번호를 바꾸면 막는다', async () => {
  w.edit(STOCK, 'quantity_delta = 2', 'quantity_delta = 12');
  assert.equal((await check()).length, 1);
});

test('빠지거나 달라진 호환성 규칙은 내용이 같아도 다시 등록할 때 맞춘다', async () => {
  const path = (id) => `/groups/${registry.GROUP}/artifacts/${id}/rules`, [json, api] = ['commerce.order.confirmed.v1', 'order-openapi'];
  await registry.api('DELETE', `${path(json)}/COMPATIBILITY`);
  await registry.api('PUT', `${path(api)}/COMPATIBILITY`, { ruleType: 'COMPATIBILITY', config: 'NONE' });
  const again = await registry.publish(w.catalog().contracts);
  assert.deepEqual([again.unchanged, again.rules], [54, 2]);
  assert.equal((await registry.api('GET', `${path(json)}/COMPATIBILITY`)).config, 'FORWARD_TRANSITIVE');
  assert.equal((await registry.api('GET', `${path(api)}/COMPATIBILITY`)).config, 'BACKWARD');
  assert.equal((await registry.publish(w.catalog().contracts)).rules, 0);
});
test('깨지는 변경을 등록하기로 정했으면 그 계약만 등록하고 규칙을 다시 붙인다', async () => {
  const id = 'commerce.order.confirmed.v1';
  w.conflict('01');
  const { contracts } = w.catalog();
  await assert.rejects(registry.publish(contracts), /refused to publish/);
  await assert.rejects(registry.publish(contracts, contracts, { allowBreaking: '없는 계약', reason: '시험' }), /does not publish that contract/);
  assert.equal((await registry.publish(contracts, contracts, { allowBreaking: id, reason: '시험' })).updated >= 1, true);
  assert.equal((await registry.api('GET', `/groups/${registry.GROUP}/artifacts/${id}/rules/COMPATIBILITY`)).config, 'FORWARD_TRANSITIVE');
});

for (const [id, file, from, field] of [
  ['commerce.review.published.v1', 'specs/json-schema/review.published.v1.schema.json', '"properties": {', (name) => `"properties": {\n    "${name}": { "type": "string" },`],
  ['commerce.wms.outbound-shortage.v1', 'specs/proto/commerce/wms/v1/outbound_shortage.proto', '  bool continues = 5;', (name) => `  bool continues = 5;\n  string ${name} = 6;`],
]) test(`깨지는 변경을 등록한 뒤에도 다음 변경을 등록할 수 있다: ${id}`, async () => {
  const state = async (v) => (await registry.api('GET', `/groups/${registry.GROUP}/artifacts/${id}/versions/${v}`)).state;
  await registry.publish(...mine(id));
  const first = Number(await registry.latest(id)), added = field('memo');
  w.edit(file, from, added);
  await registry.publish(...mine(id));
  const removed = await registry.fetchContract(id, String(first + 1));
  w.edit(file, added, from);
  // 배포된 서비스가 있어도 등록한다. 배포는 can-i-deploy가 막는다.
  assert.deepEqual((await registry.publish(...mine(id), { allowBreaking: id, reason: '시험' })).excluded, [String(first + 1)]);
  assert.deepEqual([await state(first), await state(first + 1), await state(first + 2)], ['ENABLED', 'DISABLED', 'ENABLED']);
  assert.deepEqual(await registry.check(...mine(id)), []);
  assert.deepEqual((await registry.publish(...mine(id), { allowBreaking: id, reason: '시험' })).excluded, []);
  w.edit(file, from, field('remark'));
  assert.deepEqual(await registry.check(...mine(id)), []);
  assert.equal((await registry.publish(...mine(id))).updated, 1);
  // 비교에서 뺀 버전도 다른 프로세스에서 읽을 수 있어야 한다. 이 프로세스는 이미 읽은 본문을 기억한다.
  const read = `import { fetchContract, versionOfContent } from '${new URL('../lib/registry.js', import.meta.url)}'; const c = await fetchContract('${id}', '${first + 1}'); console.log(JSON.stringify([c.content, await versionOfContent(c)]));`;
  assert.deepEqual(JSON.parse(execFileSync('node', ['--input-type=module', '-e', read], { encoding: 'utf8' })), [removed.content, String(first + 1)]);
});
test('최신 버전과 내용이 같은 계약은 규칙 위반으로 표시하지 않는다', async () => {
  const id = 'commerce.review.published.v1', file = 'specs/json-schema/review.published.v1.schema.json', added = '"properties": {\n    "temp": { "type": "string" },';
  w.edit(file, '"properties": {', added);
  await registry.publish(...mine(id), { allowBreaking: id, reason: '시험' });
  w.edit(file, added, '"properties": {');
  const { excluded } = await registry.publish(...mine(id), { allowBreaking: id, reason: '시험' });
  assert.ok(excluded.length);
  // 이 기능이 없던 때에 등록한 상태로 되돌린다.
  await registry.api('PUT', `/groups/${registry.GROUP}/artifacts/${id}/versions/${excluded.at(-1)}/state`, { state: 'ENABLED' });
  assert.deepEqual(await registry.check(...mine(id)), []);
  assert.deepEqual((await registry.publish(...mine(id), { allowBreaking: id, reason: '시험' })).excluded, [excluded.at(-1)]);
});

const ORDER = 'commerce.order.confirmed.v1', NOTE = ['specs/json-schema/order.confirmed.v1.schema.json', '"confirmedAt": {', '"note": { "type": "string" },\n    "confirmedAt": {'];
const mine = (id) => { const { contracts } = w.catalog(); return [contracts, contracts.filter((c) => c.artifactId === id)]; };
test('이전 내용으로 되돌리면 최신 버전도 되돌린 내용이 되고, 다시 등록해도 버전이 늘지 않는다', async () => {
  const id = 'wms-openapi', content = async () => (await registry.fetchContract(id, await registry.latest(id))).content, change = ['specs/openapi/wms.yaml', 'title: ', 'title: 바뀐 '];
  await registry.publish(...mine(id));
  const first = await content(), at = Number(await registry.latest(id));
  w.edit(...change);
  assert.equal((await registry.publish(...mine(id))).updated, 1);
  assert.notEqual(await content(), first);
  w.edit(change[0], change[2], change[1]);
  assert.equal((await registry.publish(...mine(id))).updated, 1);
  assert.deepEqual([await content(), Number(await registry.latest(id))], [first, at + 2]);
  assert.equal((await registry.publish(...mine(id))).unchanged, 1);
  assert.equal(await registry.versionOfContent(mine(id)[1][0]), String(at + 2));
});
test('호환성 규칙이 되돌리는 변경을 막으면 등록하는 방법을 알린다', async () => {
  const id = 'wms-openapi', add = ['specs/openapi/wms.yaml', 'paths:\n', 'paths:\n  /ping:\n    get:\n      operationId: ping\n      responses:\n        \'204\':\n          description: 성공\n'];
  await registry.publish(...mine(id));
  w.edit(...add);
  await registry.publish(...mine(id));
  w.edit(add[0], add[2], add[1]);
  await assert.rejects(registry.publish(...mine(id)), /restores the content of an earlier version.*ojak publish --allow-breaking wms-openapi --reason/);
  // 이유가 없으면 아무것도 등록하지 않는다. 등록하면 이유와 등록한 계정이 그 버전에만 남는다.
  const at = await registry.latest(id);
  for (const reason of [undefined, ' \n']) await assert.rejects(registry.publish(...mine(id), { allowBreaking: id, reason }), /Give the reason/);
  await assert.rejects(registry.publish(...mine(id), { allowBreaking: id, reason: 'x'.repeat(501) }), /too long/);
  assert.equal(await registry.latest(id), at);
  assert.equal((await registry.publish(...mine(id), { allowBreaking: id, reason: '쓰는 서비스가 없음\n\u001b[31mABC-12' })).updated, 1);
  const [now, ...older] = await registry.versionList(id);
  assert.deepEqual(now.allowedBreaking, { reason: '쓰는 서비스가 없음 [31mABC-12', account: 'service-account-ojak-ci' });
  assert.ok(older.every((v) => !v.allowedBreaking));
});
test('JSON 스키마의 들여쓰기만 다르면 바뀌지 않은 계약으로 본다', async () => {
  const file = `${w.root}/${NOTE[0]}`, [all, own] = mine(ORDER);
  await registry.publish(all, own, { allowBreaking: ORDER, reason: '시험' });
  const at = await registry.latest(ORDER);
  writeFileSync(file, JSON.stringify(JSON.parse(readFileSync(file, 'utf8')), null, 4));
  assert.equal((await registry.publish(...mine(ORDER))).unchanged, 1);
  assert.deepEqual(await registry.propose(mine(ORDER)[1], 'indent'), []);
  assert.equal(await registry.versionOfContent(mine(ORDER)[1][0]), at);
  w.edit(file.slice(w.root.length + 1), '"confirmedAt": {', '"note": { "type": "string" }, "confirmedAt": {');
  assert.deepEqual((await registry.propose(mine(ORDER)[1], 'indent')).map((r) => [r.id, r.changed]), [[ORDER, true]]);
});
test('제안 그룹에 이름이 없는 버전이 있어도 제안 목록을 읽는다', async () => {
  await registry.propose([{ ...mine('order-openapi')[1][0], content: `${mine('order-openapi')[1][0].content}\n# 제안\n` }], 'named');
  await registry.api('POST', `/groups/${registry.GROUP}-proposals/artifacts`, { artifactId: 'nameless', artifactType: 'OPENAPI', firstVersion: { content: { content: 'openapi: 3.0.3\ninfo: { title: t, version: "1" }\npaths: {}\n', contentType: 'application/x-yaml' } } });
  const names = (await registry.proposals()).map((p) => p.proposal);
  assert.ok(names.includes('named') && names.every(Boolean));
});
test('거둔 제안은 목록에서 빠지고, 다시 제안하면 다음 개정으로 열린다. 병합된 제안은 거두지 않는다', async () => {
  const id = 'point-openapi', [all, [own]] = mine(id), draft = (note) => [{ ...own, content: own.content.replace('summary: 적립금 잔액', `summary: 적립금 잔액 ${note}`) }], open = async () => (await registry.proposals()).filter((p) => p.proposal === 'drop').map((p) => p.revision);
  await registry.publish(all, [own]);
  await registry.propose(draft('조회'), 'drop');
  assert.deepEqual(await open(), [1]);
  assert.deepEqual(await registry.withdraw('drop'), [id]);
  assert.deepEqual(await open(), []);
  await assert.rejects(registry.proposed('drop'), (e) => e.withdrawn === 'drop' && /The proposal drop was withdrawn/.test(e.message));
  await assert.rejects(registry.withdraw('drop'), /was withdrawn/);
  await assert.rejects(registry.withdraw('never'), /No such proposal: never/);
  assert.deepEqual((await registry.propose(draft('조회'), 'drop')).map((r) => [r.revision, r.changed]), [[3, true]]); // 같은 내용이어도 다시 연다.
  assert.deepEqual(await open(), [3]);
  await registry.publish(all, draft('조회'));
  await assert.rejects(registry.withdraw('drop'), /already merged/);
});
// 새 버전을 등록하므로 마지막에 둔다.
test('전에 받은 계약은 다시 받지 않고, 바뀐 계약만 받는다', async (t) => {
  await registry.registered();
  const calls = [], real = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', (url, init) => { calls.push(String(url)); return real(url, init); });
  await registry.registered();
  assert.deepEqual(calls.filter((u) => u.includes('/content')), []);
  assert.ok(calls.length <= 4, `요청 ${calls.length}회`);
  w.edit(...SAFE['Protobuf 이벤트에 필드 추가']);
  const all = w.catalog().contracts;
  await registry.publish(all, all.filter((c) => c.artifactId === 'commerce.wms.stock-adjusted.v1'));
  calls.length = 0;
  const { contracts } = await registry.registered();
  assert.equal(calls.filter((u) => u.includes('/content')).length, 1);
  assert.match(contracts.find((c) => c.artifactId === 'commerce.wms.stock-adjusted.v1').content, /note = 9/);
});
test('비활성화한 버전은 목록으로 읽을 때도 최신 버전으로 보지 않는다', async () => {
  const id = 'review-openapi', path = `/groups/${registry.GROUP}/artifacts/${id}/versions`, read = async () => (await registry.registered()).contracts.find((c) => c.artifactId === id).version;
  const before = await registry.latest(id), { content } = w.catalog().byId.get(id);
  const { version } = await registry.api('POST', path, { content: { content: `${content}\n# 새 버전`, contentType: 'application/x-yaml' } });
  await registry.api('PUT', `${path}/${version}/state`, { state: 'DISABLED' });
  assert.deepEqual([await registry.latest(id), await read()], [before, before]);
});

test('참조하는 스키마가 바뀌면 AsyncAPI도 함께 새 버전이 되고, 나머지 계약은 그대로 둔다', async () => {
  const name = `refs-${process.pid}`;
  const schema = (more) => ({ artifactId: `${name}.v1`, type: 'JSON', owner: 'order', file: `specs/json-schema/${name}.json`, contentType: 'application/json', content: JSON.stringify({ $schema: 'http://json-schema.org/draft-07/schema#', type: 'object', properties: { id: { type: 'string' }, ...more } }) });
  const api = { artifactId: `${name}-asyncapi`, type: 'ASYNCAPI', owner: 'order', file: `specs/asyncapi/${name}.yaml`, contentType: 'application/x-yaml', refs: [`../json-schema/${name}.json`], content: `asyncapi: 3.0.0\ninfo: { title: ${name}, version: 1.0.0 }\nchannels:\n  a: { address: ${name}.v1, messages: { m: { payload: { schemaFormat: 'application/schema+json;version=draft-07', schema: { $ref: ../json-schema/${name}.json } } } } }\n` };
  const counts = async (contracts) => { const { created, updated, unchanged } = await registry.publish(contracts); return [created, updated, unchanged]; };
  const alone = { ...schema(), artifactId: `${name}-alone.v1`, file: `specs/json-schema/${name}-alone.json` };
  assert.deepEqual(await counts([alone, schema(), api]), [3, 0, 0]);
  assert.deepEqual(await counts([alone, schema(), api]), [0, 0, 3]);
  assert.deepEqual(await counts([alone, schema({ note: { type: 'string' } }), api]), [0, 2, 1]);
});
