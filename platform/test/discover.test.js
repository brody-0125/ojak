// 검색 확장과 추가 명령. 레지스트리 없이 저장소의 스펙으로 확인한다.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { after, before, test } from 'node:test';
import { SOURCE, workspace } from './support.js';
import { callable, declare, serverOnly } from '../lib/generation/codegen.js';
import { search } from '../lib/explore.js';
import { init } from '../lib/init.js';
import { requestSubscription } from '../lib/events/request.js';
import { procedure } from '../lib/rules.js';
import { nextStep } from '../lib/nextstep.js';

let w, catalog;
before(() => { w = workspace(); catalog = w.catalog(); });
after(() => w.remove());

const key = (r) => `${r.id} ${r.name}`;
const everything = () => search(catalog, { limit: 10_000 }).results;

test('offset으로 끝까지 읽으면 빠지거나 겹치는 항목이 없다', () => {
  for (const args of [{}, { query: '조회' }, { kind: 'rest' }]) {
    const all = search(catalog, { ...args, limit: 10_000 }).results.map(key), paged = [];
    for (let offset = 0; offset < all.length; offset += 7) paged.push(...search(catalog, { ...args, offset, limit: 7 }).results.map(key));
    assert.deepEqual(paged, all);
  }
  const first = search(catalog, { any: [['상품']], limit: 3 }).groups[0], rest = search(catalog, { any: [['상품']], offset: 3, limit: 10_000 }).groups[0];
  assert.equal(first.candidates.length + rest.candidates.length, first.total);
  assert.equal(first.more, first.total - 3);
});

test('낱말이 이름과 요약에 있는 항목은 모두 나오고 필드에서 찾은 것보다 앞에 온다', () => {
  for (const word of ['주문', '배송', 'order', '재고', 'sku']) {
    const inHead = everything().filter((r) => `${r.id} ${r.name} ${r.address} ${r.summary}`.toLowerCase().includes(word));
    const found = search(catalog, { query: word, limit: 10_000 }).results.map(key);
    assert.deepEqual(found.slice(0, inHead.length).sort(), inHead.map(key).sort(), word);
  }
});

test('필드 이름으로 찾고 맞은 경로를 알려 준다', () => {
  const [found] = search(catalog, { query: 'averagerating', kind: 'rest' }).results;
  assert.equal(found.id, 'review-openapi');
  assert.ok(found.matched.some((path) => path.endsWith('averageRating')));
  assert.ok(search(catalog, { query: 'averagerating', kind: 'graphql' }).total > 0, 'interface 타입의 필드도 찾는다');
});

test('묶음으로 찾으면 항목의 내용은 한 번만 적고 입력과 필드를 함께 준다', () => {
  const { groups, results, total } = search(catalog, { any: [['재고', 'stock'], ['재고', '수량']] });
  assert.equal(new Set(results.map(key)).size, results.length);
  assert.ok(groups.every((g) => g.candidates.length <= 8));
  assert.ok(total >= results.length);
  const availability = results.find((r) => r.name === 'getAvailability');
  assert.deepEqual(availability.inputs, ['query skuIds']);
  assert.ok(availability.fields.includes('items[].available'));
  assert.equal(search(catalog, { outline: true }).contracts.flatMap((c) => c.operations).length, everything().length);
  assert.throws(() => search(catalog, { query: 'a', any: [['b']] }), /only one of/);
});

test('안내의 <reason>을 그대로 쓰면 구독을 만들지 않는다', () => {
  assert.throws(() => requestSubscription(catalog, 'commerce.order.confirmed.v1', 'review', '<reason>'), /Replace <reason> in --purpose/);
});

test('묶음에 여러 낱말로 적은 말과 붙여 쓴 말도 찾는다', () => {
  const { groups } = search(catalog, { any: [['order completed'], ['구매확정'], ['주문을 취소'], ['order nope']] });
  assert.ok(groups[0].candidates[0].startsWith('commerce.order.completed.v1'), groups[0].candidates.join());
  assert.ok(groups[1].candidates.includes('order-openapi completeOrder'), groups[1].candidates.join());
  assert.ok(groups[2].candidates.includes('order-openapi cancelOrder'), groups[2].candidates.join());
  assert.equal(groups[3].total, 0);
});

test('caller의 호출 가능 여부가 권한 판정과 같다', () => {
  const rest = search(catalog, { kind: 'rest', limit: 10_000 }).results;
  for (const project of catalog.projects) {
    for (const r of search(catalog, { kind: 'rest', caller: project.name, limit: 10_000 }).results) {
      const denied = r.owner !== project.name && callable(catalog.docs.get(r.id), project.name, [r.name]).denied.length > 0;
      // 브라우저 앱은 권한을 받아도 부를 수 없으므로 BFF가 먼저다.
      const browser = serverOnly(catalog.docs.get(r.id), project, [r.name]).length > 0;
      assert.equal(r.access, browser ? 'needs-bff' : denied ? 'needs-permission' : 'ok', `${project.name} ${r.name}`);
    }
  }
  assert.ok(rest.length > 50);
});

const step = (service, operation, caller, fields) => nextStep(catalog, catalog.byId.get(`${service}-openapi`), { operation, caller, fields });

test('추가할 수 없는 후보에는 명령 대신 다음 할 일을 준다', () => {
  assert.equal(step('shipping', 'getShipment', 'web').status, 'needs-bff');
  assert.equal(step('order', 'getShippingAddress', 'display').status, 'needs-permission');
  assert.match(step('order', 'getShippingAddress', 'display').commandAfterApproval, /^ojak add order-api --service display /);
  assert.equal(step('catalog', 'batchGetSkus', 'order', ['items[].name']).status, 'declared');
  assert.equal(step('catalog', 'batchGetSkus', 'nobody').status, 'not-initialized');
  assert.match(step('catalog', 'batchGetSkus', 'nobody').note, /ojak init --service nobody/);
  assert.equal(nextStep(catalog, catalog.byId.get('commerce.order.confirmed.v1'), { caller: 'review' }).command, `ojak request subscribe commerce.order.confirmed.v1 --service review --purpose '<reason>'`);
  assert.throws(() => step('catalog', 'batchGetSkus', 'order', ['items[].nothing']), /not in the spec/);
});

test('추가 명령은 이미 선언한 필드를 남기고, 고치지 않고 실행하면 성공한다', () => {
  const found = step('catalog', 'batchGetSkus', 'order', ['items[].imageUrl']);
  assert.equal(found.status, 'add');
  const before = catalog.project('order').apis.find((a) => a.service === 'catalog').fields.batchGetSkus;
  assert.ok(before.every((f) => found.add_api.fields.includes(f)));
  const run = spawnSync('bash', ['-c', found.command.replace(/^ojak/, `node ${SOURCE}platform/ojak.js`) + ' --local'], { cwd: w.root, encoding: 'utf8', env: { ...process.env, OJAK_ROOT: w.root } });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(w.catalog().project('order').apis.find((a) => a.service === 'catalog').fields.batchGetSkus, found.add_api.fields);
});

test('AGENTS.md와 plan_feature는 같은 절차를 쓴다', () => {
  const root = mkdtempSync(`${tmpdir()}/init-`);
  spawnSync('git', ['init', '-q', root]);
  writeFileSync(`${root}/package.json`, '{}');
  init({ service: 'sample' }, { project: 'a/b', ref: 'main', image: 'x' }, root);
  assert.ok(readFileSync(`${root}/AGENTS.md`, 'utf8').includes(procedure()));
  rmSync(root, { recursive: true });
});

test('deprecated인 API는 검색 결과와 추가 안내, 추가 명령의 출력에 표시된다', () => {
  const own = workspace();
  try {
    own.edit('specs/openapi/catalog.yaml', 'operationId: batchGetSkus', 'deprecated: true\n      operationId: batchGetSkus');
    const changed = own.catalog(), first = (c) => search(c, { query: 'catalog sku', kind: 'rest', limit: 10_000 }).results.find((r) => r.name === 'batchGetSkus');
    assert.equal(first(changed).deprecated, true);
    assert.equal(first(catalog).deprecated, undefined);
    assert.ok(search(changed, { outline: true }).contracts.flatMap((c) => c.operations).some((o) => /^batchGetSkus: .*\[deprecated\]$/.test(o)));
    const found = nextStep(changed, changed.byId.get('catalog-openapi'), { operation: 'batchGetSkus', caller: 'order', fields: ['items[].imageUrl'] });
    assert.equal(found.status, 'add');
    assert.match(found.note, /deprecated and plans to remove them: batchGetSkus\./);
    const ojak = (...args) => spawnSync('node', [`${SOURCE}platform/ojak.js`, ...args], { cwd: own.root, encoding: 'utf8', env: { ...process.env, OJAK_ROOT: own.root } });
    const added = ojak('add', 'catalog-api', '--service', 'order', '--operations', 'batchGetSkus', '--fields', 'items[].skuId', '--local');
    assert.equal(added.status, 0, added.stderr);
    assert.match(added.stdout, /plans to remove them: batchGetSkus\./);
    const checked = ojak('check', 'order');
    assert.match(checked.stdout, /order: the provider plans to remove these APIs or fields \(deprecated\)\..*catalog-openapi batchGetSkus/);
  } finally { own.remove(); }
});

test('이벤트의 다음 명령에는 고른 필드가 들어가고, 첫 구독이면 소유 팀을 적는 자리가 있다', () => {
  const event = catalog.byId.get('commerce.catalog.product-changed.v1');
  assert.throws(() => nextStep(catalog, event, { caller: 'review', fields: ['skus[].cost'] }), /not in the spec: skus\[\]\.cost/);
  assert.match(nextStep(catalog, event, { caller: 'review' }).note, /List the fields it reads/);
  const found = nextStep(catalog, event, { caller: 'review', fields: ['skus[].price'] });
  assert.equal(found.command, `ojak request subscribe ${event.artifactId} --service review --purpose '<reason>' --fields 'skus[].price'`);
  assert.doesNotMatch(found.note, /List the fields|<team>/);
  const first = nextStep({ ...catalog, byId: new Map([...catalog.byId].filter(([id]) => id !== 'review-asyncapi')) }, event, { caller: 'review', fields: ['skus[].price'] });
  assert.match(first.note, /<team>, the team that owns this service/);
  assert.match(first.note, /Teams in use: .*주문팀/);
  assert.match(first.command, / --team '<team>' --fields 'skus\[\]\.price'$/);
});

test('이미 구독한 이벤트에서 아직 읽지 않는 필드를 고르면 그 필드를 더하는 명령을 준다', () => {
  const id = 'commerce.catalog.product-changed.v1', event = catalog.byId.get(id), caller = 'display', now = catalog.project(caller).events[id];
  assert.ok(Array.isArray(now), '예시의 display는 필드를 골라 적는다');
  const other = 'categoryId';
  assert.ok(!now.includes(other));
  const found = nextStep(catalog, event, { caller, fields: [now[0], other] });
  assert.equal(found.status, 'declared');
  assert.match(found.note, /does not read categoryId yet/);
  const run = spawnSync('bash', ['-c', found.command.replace(/^ojak/, `node ${SOURCE}platform/ojak.js`)], { cwd: w.root, encoding: 'utf8', env: { ...process.env, OJAK_ROOT: w.root, REGISTRY_GROUP: 'commerce' } });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(w.catalog().project(caller).events[id], [...now, other]);
  assert.equal(nextStep(catalog, event, { caller, fields: [now[0]] }).command, undefined);
});

test('GraphQL은 쿼리를 적을 자리를 알리고, 이미 부르는 조회를 표시한다', () => {
  const graphql = catalog.byId.get('display-graphql');
  const first = nextStep(catalog, graphql, { operation: 'page', caller: 'review' });
  assert.match(first.note, /uses: \{ display: \{ graphql: queries\/\*\.graphql \} \}.*does not generate code.*ojak pull display-graphql/);
  assert.match(nextStep(catalog, graphql, { operation: 'page', caller: 'web' }).note, /files that ojak\.yaml of web lists \(services\/display\/queries/);
  for (const name of ['display', 'display-graphql', 'display-api']) assert.throws(() => declare(catalog, 'review', name, ['page']), /^Error: display-graphql is a GraphQL contract\. Write the query/, name);
  const used = search(catalog, { kind: 'graphql', caller: 'web', limit: 100 }).results.filter((r) => r.used).map((r) => r.name);
  assert.deepEqual(used.sort(), ['page', 'productPage']);
  assert.ok(search(catalog, { query: 'price', kind: 'graphql' }).results[0].matched.includes('sections[].products[].price'), '목록 안의 필드에는 []를 적는다');
});

test('코드에 적힌 주소로 API를 찾는다', () => {
  const at = (query) => search(catalog, { query }).results.map((r) => r.name);
  assert.deepEqual(at('http://localhost:8092/api/v1/skus/batch-get'), ['batchGetSkus']);
  assert.deepEqual(at('GET https://api.example.com/catalog/products/PRD-1?expand=skus'), ['getProduct']);
  assert.deepEqual(at('/api/v1/products/${productId}').sort(), ['getProduct', 'updateProduct']);
  assert.deepEqual(at('/v2/products/PRD-1/reviews'), ['getProductReviews'], '더 짧게 맞는 주소는 넣지 않는다');
  assert.deepEqual(at('/nothing/like/this'), []);
  assert.ok(at('/orders').length > 1, '낱말로 찾은 것이 있으면 그대로 둔다');
});

test('조회라고 적으면 요약에 그 말이 없어도 읽는 API를 먼저 보여 준다', () => {
  const found = (query) => search(catalog, { query, limit: 10_000 }), first = (query) => key(found(query).results[0]);
  for (const query of ['주문 조회', '조회 주문', '주문을 조회하기', '주문 가져오기']) assert.equal(first(query), 'order-openapi getOrder', query);
  assert.equal(first('상품 조회'), 'catalog-openapi getProduct');
  assert.equal(first('쿠폰 조회'), 'promotion-openapi getCoupons');
  assert.equal(first('결제 조회'), 'payment-openapi getPayment', '요약에 그대로 있는 것이 먼저다');
  assert.equal(first('쿠폰 발급'), 'promotion-openapi issueCoupon', '읽는다는 말이 없으면 전과 같다');
  // 일부만 맞을 때, 읽는 API라는 것만으로는 찾은 것으로 보지 않는다.
  assert.equal(found('없는낱말 조회').total, 0);
  assert.equal(found('주문 이벤트 조회').results[0].kind, 'event');
  assert.equal(search(catalog, { any: [['상품 조회']] }).groups[0].candidates[0], 'catalog-openapi getProduct');
});

test('이름과 요약에 맞는 것이 없으면 필드나 스펙의 제목에 일부 낱말이 있는 것을 보여 준다', () => {
  const { partial, results } = search(catalog, { query: '알림 끄기' });
  assert.equal(partial, true);
  assert.deepEqual([...new Set(results.map((r) => r.owner))], ['notification']);
  assert.equal(search(catalog, { query: '없는낱말 끄기' }).total, 0);
});

test('검색어에 이벤트나 토픽이라고 적으면 이벤트를 먼저 보여 준다', () => {
  const kinds = (args) => search(catalog, { ...args, limit: 10_000 }).results.map((r) => r.kind);
  for (const query of ['주문 이벤트', 'order event', 'Order events', '주문 토픽', '주문 이벤트를']) {
    const found = kinds({ query }), last = found.lastIndexOf('event');
    assert.ok(last > 0, query);
    assert.ok(found.slice(0, last).every((k) => k === 'event'), `${query}: ${found}`);
  }
  // 이벤트라고만 적으면 이벤트를 모두 보여 준다.
  const events = search(catalog, { kind: 'event', limit: 10_000 }).results.map(key).sort();
  for (const args of [{ query: '이벤트' }, { query: 'topics' }, { any: [['event']] }]) assert.deepEqual(search(catalog, { ...args, limit: 10_000 }).results.map(key).sort(), events, JSON.stringify(args));
  assert.match(search(catalog, { any: [['주문 이벤트', 'order event']] }).groups[0].candidates[0], /^commerce\.order\./);
  assert.equal(kinds({ query: '주문 취소' })[0], 'rest', '적지 않으면 전과 같다');
});
