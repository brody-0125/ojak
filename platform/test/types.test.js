import assert from 'node:assert/strict';
import { after, before, beforeEach, afterEach, test } from 'node:test';
import { dropGroups, registry, workspace } from './support.js';
import { recordDeployment } from '../lib/deployment/deployments.js';
import { pairProblems, typeChanges } from '../lib/compatibility/compat.js';
import { blocking, canIDeploy, impact, impactMarkdown } from '../lib/deployment/impact.js';

const ENV = 'prod';
let w;
before(async () => {
  const start = workspace(), catalog = start.catalog();
  await registry.publish(catalog.contracts);
  await Promise.all(catalog.projects.map((p) => recordDeployment({ ...catalog, project: (n) => ({ ...catalog.project(n), lock: null }) }, ENV, p.name, 'v1')));
  start.remove();
});
after(() => dropGroups());
beforeEach(() => { w = workspace(); });
afterEach(() => w.remove());

const unlocked = (catalog) => { for (const p of catalog.projects) p.lock = null; return catalog; };

test('GraphQL 필드 타입만 바꿔도 impact와 can-i-deploy가 깨짐으로 알린다', async () => {
  w.edit('specs/graphql/display.graphql', '  price: Int!\n', '  price: String!\n');
  const [change] = await impact(unlocked(w.catalog()), ENV);
  const broken = change.users.filter((u) => blocking(u.problems));
  assert.deepEqual(broken.map((u) => u.name).sort(), ['app', 'web']);
  assert.ok(broken[0].problems.some((p) => p.path.endsWith('page.sections.products.price') && p.message === 'type String! is read as Int!'), JSON.stringify(broken[0].problems));
  assert.deepEqual(change.types, [{ path: 'ProductCard.price', before: 'Int!', after: 'String!' }]);
  assert.match(impactMarkdown([change], ENV), /ProductCard\.price: was Int!, now String!/);
  assert.ok((await canIDeploy(unlocked(w.catalog()), 'display', ENV)).some((r) => blocking(r.problems)));
});

const schema = (body) => ({ type: 'GRAPHQL', content: `${body}` });
const BASE = `type Query { item(filter: Filter): Item }
input Filter { kind: Kind!, note: String }
enum Kind { A B }
interface Node { id: ID! }
type Item implements Node { id: ID!, count: Int, tags: [String!]!, state: State!, ref: ID! }
enum State { ON OFF }`;
const QUERY = [{ file: 'q/Item.graphql', text: 'query Item($filter: Filter) { item(filter: $filter) { ...Part ... on Node { id } total: count tags state ref } } fragment Part on Item { count }' }];
const check = (from, to) => pairProblems(schema(BASE.replace(from, to)), schema(BASE), { queries: QUERY }).filter((p) => p.level === 'block').map((p) => p.path);

test('GraphQL 응답과 입력의 타입 변경을 구분한다', () => {
  assert.deepEqual(check('count: Int,', 'count: Int!,'), []);
  assert.deepEqual(check('count: Int,', 'count: Float,'), ['q/Item.graphql item.count', 'q/Item.graphql item.total']);
  assert.deepEqual(check('tags: [String!]!', 'tags: String!'), ['q/Item.graphql item.tags']);
  assert.deepEqual(check('tags: [String!]!', 'tags: [String]!'), ['q/Item.graphql item.tags']);
  assert.deepEqual(check('enum State { ON OFF }', 'enum State { ON OFF PAUSED }'), ['q/Item.graphql item.state']);
  assert.deepEqual(check('enum State { ON OFF }', 'enum State { ON }'), []);
  assert.deepEqual(check('ref: ID!', 'ref: String!'), []); // ID와 String은 모두 문자열로 온다.
  assert.deepEqual(check('ref: ID!', 'ref: Int!'), ['q/Item.graphql item.ref']);
  assert.deepEqual(check('enum Kind { A B }', 'enum Kind { A }'), ['q/Item.graphql $filter.kind']);
  assert.deepEqual(check('kind: Kind!', 'kind: String!'), ['q/Item.graphql $filter.kind']);
  assert.deepEqual(check('note: String }', 'note: String! }'), ['q/Item.graphql $filter.note']);
  assert.deepEqual(check('note: String }', 'note: Int }'), []);
  assert.deepEqual(check('note: String }', 'note: String, limit: Int }'), []);
  assert.deepEqual(check('item(filter: Filter)', 'item(filter: Filter, page: Int)'), []);
  // 인자 타입은 쿼리 검증이 잡는다.
  assert.equal(check('item(filter: Filter)', 'item(filter: String)').length > 0, true);
});

const api = (schemaText) => ({ type: 'OPENAPI', content: `openapi: 3.0.3
info: { title: a, version: '1' }
paths:
  /a:
    post:
      operationId: save
      requestBody: { content: { application/json: { schema: { type: object, properties: { n: ${schemaText} } } } } }
      responses:
        '200': { content: { application/json: { schema: { type: object, properties: { n: ${schemaText} } } } } }
` });
const problems = (from, to) => pairProblems(api(to), api(from), { caller: 'x', operations: ['save'] });
const INT = '{ type: integer }', INT32 = '{ type: integer, format: int32 }', INT64 = '{ type: integer, format: int64 }';

test('정수와 실수의 형식만 바뀌면 깨짐이 아니라 확인으로 알린다', () => {
  for (const [from, to, path] of [
    [INT32, INT, 'save response.n'], [INT, INT32, 'save request.n'], [INT, INT64, 'save request.n'],
    ['{ type: number, format: double }', '{ type: number, format: float }', 'save request.n'],
  ]) {
    const found = problems(from, to);
    assert.ok(!blocking(found), `${from} -> ${to}: ${JSON.stringify(found)}`);
    if (to !== INT64) assert.deepEqual(found.map((p) => [p.path, p.level]), [[path, 'warn']], `${from} -> ${to}`);
    assert.equal(typeChanges(api(to), api(from)).length, 2);
  }
});

test('읽지 않는 필드의 타입 변경도 목록에 적는다', () => {
  assert.deepEqual(typeChanges(api('{ type: string }'), api(INT)), [
    { path: 'save request.n', before: 'integer', after: 'string' }, { path: 'save response.n', before: 'integer', after: 'string' },
  ]);
  const event = (type) => ({ type: 'JSON', content: JSON.stringify({ type: 'object', properties: { a: { type: 'array', items: { type } } } }) });
  assert.deepEqual(typeChanges(event('string'), event('integer')), [{ path: 'a[]', before: 'integer', after: 'string' }]);
});
