// 의미 변경 감지. 인수 조건 M-2~M-5, M-8~M-12는 레지스트리 없이 저장소의 스펙으로 확인한다.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { after, before, test } from 'node:test';
import { workspace } from './support.js';
import { deprecatedUses, useOf } from '../lib/deployment/impact.js';
import { applyJudgments, readJudgments } from '../lib/compatibility/judgments.js';
import { deprecatedIn, meaningChanges } from '../lib/compatibility/meaning.js';

let w, catalog;
before(() => { w = workspace(); catalog = w.catalog(); });
after(() => w.remove());

const contract = (id) => catalog.byId.get(id);
const edited = (id, from, to) => {
  const c = contract(id), content = c.content.replaceAll(from, to);
  assert.notEqual(content, c.content, `${id}에 ${from}이 없다`);
  return { ...c, content };
};
const usedBy = (service, after, before) => meaningChanges(after, before, useOf(catalog, catalog.project(service), after.artifactId));
const SELLER = '직매입 상품이면 없다.', PLATFORM = '직매입 상품이면 PLATFORM이다.';

test('M-2: 공백과 줄바꿈만 바꾼 설명은 변경이 아니다', () => {
  const before = contract('commerce.order.completed.v1');
  assert.deepEqual(meaningChanges(edited(before.artifactId, SELLER, `직매입  상품이면  없다. `), before), []);
});

test('M-3: 서비스가 쓰지 않는 필드의 설명을 바꾸면 그 서비스에는 나오지 않는다', () => {
  const before = contract('catalog-openapi');
  const after = { ...before, content: before.content.replace(/^( +)imageUrl:\n( +)type: string\n/gm, (all, _, indent) => `${all}${indent}description: new address\n`) };
  assert.equal(meaningChanges(after, before).length, 1);
  assert.equal(usedBy('cart', after, before).length, 1);
  assert.deepEqual(usedBy('order', after, before), []);
});

test('M-4: 요청 파라미터의 기본값을 바꾸면 그 API를 쓰는 서비스에 나온다', () => {
  const spec = (value) => ({ type: 'OPENAPI', artifactId: 'x-openapi', content: `openapi: 3.0.3\ninfo: {title: x, version: "1"}\npaths:\n  /a:\n    get:\n      operationId: list\n      parameters: [{name: size, in: query, schema: {type: integer, default: ${value}}}]\n      responses: {"200": {description: ok}}\n` });
  const [change] = meaningChanges(spec(50), spec(20), { operations: ['list'] });
  assert.deepEqual([change.kind, change.before, change.after, change.at], ['default', '20', '50', ['list query size']]);
  assert.deepEqual(meaningChanges(spec(50), spec(20), { operations: ['other'] }), []);
});

test('M-5: Protobuf 주석과 GraphQL 설명의 변경을 찾는다', () => {
  const proto = (note) => ({ type: 'PROTOBUF', artifactId: 'p', content: `syntax = "proto3";\npackage p.v1;\nmessage Shipped {\n  // ${note}\n  string order_id = 1;\n}\n` });
  assert.deepEqual(meaningChanges(proto('new'), proto('old')).map((m) => [m.at, m.before, m.after]), [[['order_id'], 'old', 'new']]);
  const gql = (note) => ({ type: 'GRAPHQL', artifactId: 'g', content: `type Query { product(id: ID!): Product }\ntype Product { "${note}" price: Int, name: String }` });
  const query = (text) => ({ queries: [{ file: 'q', text }] });
  assert.equal(meaningChanges(gql('tax included'), gql('tax excluded'), query('query { product(id: 1) { price } }')).length, 1);
  assert.deepEqual(meaningChanges(gql('tax included'), gql('tax excluded'), query('query { product(id: 1) { name } }')), []);
});

test('새로 더한 필드의 설명은 의미 변경이 아니다', () => {
  const schema = (properties) => ({ type: 'JSON', artifactId: 'j', content: JSON.stringify({ type: 'object', properties }) });
  assert.deepEqual(meaningChanges(schema({ a: { type: 'string' }, b: { type: 'string', description: 'new' } }), schema({ a: { type: 'string' } })), []);
});

test('M-12: 이벤트의 설명을 고치면 그 필드를 쓰는 settlement가 나온다', () => {
  const before = contract('commerce.order.completed.v1');
  assert.equal(usedBy('settlement', edited(before.artifactId, SELLER, PLATFORM), before).length, 1);
});

test('M-9, M-10, M-11: 판단은 형식과 근거를 확인해 붙이고, 지난 판단은 따로 돌려준다', () => {
  const dir = mkdtempSync(`${tmpdir()}/judge-`), path = `${dir}/j.json`;
  const read = (judgments) => { writeFileSync(path, JSON.stringify({ version: 1, judgments })); return readJudgments(path); };
  for (const verdict of ['affected', 'not-affected', 'passes-on']) assert.throws(() => read([{ change: 'm-1', service: 'order', verdict, reason: 'r' }]), /needs evidence/);
  assert.throws(() => read([{ change: 'm-1', verdict: 'wording-only', reason: 'r', safe: true }]), /not valid/);
  const before = contract('commerce.order.completed.v1');
  const [change] = meaningChanges(edited(before.artifactId, SELLER, PLATFORM), before);
  const changed = [{ id: before.artifactId, users: [{ name: 'settlement', problems: [], meaningChanges: [change.key] }], meaningChanges: [change] }];
  const verdicts = JSON.stringify(changed.map((c) => c.users.map((u) => u.problems)));
  const evidence = [{ file: 'ojak.yaml', line: 1 }];
  const stale = applyJudgments(catalog, changed, read([
    { change: change.key, service: 'settlement', verdict: 'affected', reason: 'r', evidence },
    { change: change.key, service: 'settlement', verdict: 'not-affected', reason: 'r', evidence: [{ file: '../../etc/passwd', line: 1 }] },
    { change: 'm-old', verdict: 'wording-only', reason: 'r' },
    { change: change.key, service: 'order', verdict: 'unclear', reason: 'r' },
  ]));
  assert.deepEqual(stale.map((j) => j.change), ['m-old', change.key]);
  assert.deepEqual(change.judgments.map((j) => j.checked), ['found', 'not found']);
  assert.equal(JSON.stringify(changed.map((c) => c.users.map((u) => u.problems))), verdicts);
  rmSync(dir, { recursive: true });
});

test('선언한 필드가 있어도 allOf, oneOf, 없는 필드, 자기 참조에서 변경이 빠지지 않는다', () => {
  const api = (schema, components) => ({ type: 'OPENAPI', artifactId: 'x-openapi', content: JSON.stringify({ openapi: '3.0.3', info: { title: 'x', version: '1' }, components: { schemas: components }, paths: { '/a': { get: { operationId: 'list', responses: { 200: { description: 'ok', content: { 'application/json': { schema } } } } } } } }) });
  const ref = (name) => ({ $ref: `#/components/schemas/${name}` });
  const item = (note, extra = {}) => ({ type: 'object', properties: { name: { type: 'string', description: note }, ...extra } });
  const seen = (schema, components, fields) => meaningChanges(api(schema, components('new')), api(schema, components('old')), { operations: ['list'], fields: { list: fields } });
  const one = (schema, fields = ['name']) => assert.equal(seen(schema, (note) => ({ Item: item(note) }), fields).length, 1, JSON.stringify(schema));
  one({ allOf: [ref('Item')] });
  assert.equal(seen({ type: 'object', properties: { inner: { allOf: [ref('Item')] } } }, (note) => ({ Item: item(note) }), ['inner.name']).length, 1);
  one({ oneOf: [ref('Item')] });
  one(ref('Item'), ['name', 'addedLater']);
  assert.equal(seen(ref('Item'), (note) => ({ Item: item(note, note === 'old' ? { removed: { type: 'string' } } : {}) }), ['name', 'removed']).length, 1);
  const self = (note) => ({ Item: item(note, Object.fromEntries(Array.from({ length: 6 }, (_, i) => [`child${i}`, ref('Item')]))) });
  const start = performance.now();
  assert.equal(seen(ref('Item'), self, ['name']).length, 1);
  assert.ok(performance.now() - start < 500);
  assert.deepEqual(seen(ref('Item'), (note) => ({ Item: item(note, { other: { type: 'string' } }) }), ['other']), []);
  assert.equal(meaningChanges({ type: 'JSON', artifactId: 'j', content: '{' }, { type: 'JSON', artifactId: 'j', content: '{}' }), null);
});

test('읽지 않는 필드의 예시만 바뀌면 그 서비스의 변경으로 세지 않는다', () => {
  const contract = (example) => {
    const schema = { type: 'object', properties: { name: { type: 'string' }, categoryId: { type: 'string' } }, example };
    const paths = { '/a': { get: { operationId: 'getA', responses: { 200: { content: { 'application/json': { schema } } } } } } };
    return { type: 'OPENAPI', artifactId: 'a-openapi', content: JSON.stringify({ openapi: '3.0.3', paths }) };
  };
  const before = contract({ name: 'a', categoryId: 'C-1' }), after = contract({ name: 'a' });
  const use = (fields) => ({ operations: ['getA'], fields: { getA: fields } });
  assert.deepEqual(meaningChanges(after, before, use(['name'])), []);
  const all = meaningChanges(after, before);
  assert.equal(all.length, 1);
  assert.equal(meaningChanges(after, before, use(['categoryId']))[0].key, all[0].key);
});

test('deprecated 표시를 붙이면 그 API와 필드를 쓰는 서비스에만 나온다', () => {
  const before = contract('catalog-openapi');
  const after = edited('catalog-openapi', 'operationId: batchGetSkus', 'deprecated: true\n      operationId: batchGetSkus');
  const [change] = usedBy('order', after, before);
  assert.deepEqual([change.kind, change.before, change.after, change.at], ['deprecated', undefined, 'true', ['batchGetSkus']]);
  assert.ok(!usedBy('backoffice', after, before).length, 'batchGetSkus를 부르지 않는 서비스');
  assert.deepEqual(meaningChanges(edited('catalog-openapi', 'operationId: batchGetSkus', 'deprecated: false\n      operationId: batchGetSkus'), before), [], 'false는 적지 않은 것과 같다');
});

test('서비스가 쓰는 것 가운데 deprecated인 API와 응답 필드를 찾고 요청 필드는 넣지 않는다', () => {
  const api = { type: 'OPENAPI', artifactId: 'x-openapi', content: `openapi: 3.0.3
info: {title: x, version: "1"}
paths:
  /a:
    post:
      operationId: make
      requestBody: {content: {application/json: {schema: {type: object, properties: {old: {type: string, deprecated: true}}}}}}
      responses: {"200": {description: ok, content: {application/json: {schema: {type: object, properties: {name: {type: string, deprecated: true}, title: {type: string}}}}}}}
    get: {operationId: list, deprecated: true, responses: {"204": {description: none}}}
` };
  assert.deepEqual(deprecatedIn(api, { operations: ['make'] }), ['make name']);
  assert.deepEqual(deprecatedIn(api, { operations: ['make'], fields: { make: ['title'] } }), []);
  assert.deepEqual(deprecatedIn(api, { operations: ['make', 'list'], fields: { make: ['title'] } }), ['list']);
  const proto = { type: 'PROTOBUF', artifactId: 'p', content: 'syntax = "proto3";\npackage p.v1;\nmessage Shipped {\n  string order_id = 1 [deprecated = true];\n  string id = 2;\n}\n' };
  assert.deepEqual(deprecatedIn(proto, {}), ['order_id']);
  assert.deepEqual(deprecatedIn(proto, { fields: ['id'] }), []);
  const gql = { type: 'GRAPHQL', artifactId: 'g', content: 'type Query { product(id: ID!): Product }\ntype Product { price: Int @deprecated(reason: "use cost"), cost: Int }' };
  assert.deepEqual(deprecatedIn(gql, { queries: [{ file: 'q', text: 'query { product(id: 1) { price } }' }] }), ['Product.price']);
  assert.deepEqual(deprecatedIn(gql, { queries: [{ file: 'q', text: 'query { product(id: 1) { cost } }' }] }), []);
  const event = { type: 'JSON', artifactId: 'j', content: JSON.stringify({ type: 'object', properties: { a: { type: 'string', deprecated: true }, b: { type: 'string' } } }) };
  assert.deepEqual(deprecatedIn(event, { fields: ['a', 'b'] }), ['a']);
  assert.deepEqual(deprecatedIn({ ...event, content: '{"deprecated"' }, {}), []);
});

test('예시의 서비스 가운데 deprecated인 계약을 쓰는 서비스만 알린다', () => {
  const found = new Map(catalog.byId), marked = edited('catalog-openapi', 'operationId: batchGetSkus', 'deprecated: true\n      operationId: batchGetSkus');
  const changed = { ...catalog, root: catalog.root, byId: found.set('catalog-openapi', marked) };
  assert.deepEqual(deprecatedUses(changed, catalog.project('order')), ['catalog-openapi batchGetSkus']);
  assert.ok(!deprecatedUses(changed, catalog.project('backoffice')).some((line) => line.includes('batchGetSkus')));
});
