import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadCatalog } from '../lib/catalog.js';
import { serverUrl } from '../lib/specs.js';
import { compare, operationsOf } from '../lib/usage.js';

const catalog = loadCatalog();
const topics = (service) => catalog.project(service).consumes;

test('선언하지 않은 호출과 구독을 찾는다', () => {
  const calls = new Map([['point', new Map([['cart', new Map([['getPointBalance', 3]])]])]]);
  const { undeclared } = compare(catalog, calls, new Map([['cart', ['commerce.member.registered.v1']], ['order', topics('order')]]));
  assert.deepEqual(undeclared, [{ who: 'cart', what: 'getPointBalance of point', count: 3 }, { who: 'cart', what: 'subscription to commerce.member.registered.v1' }]);
});
test('선언했지만 쓰지 않은 것은 문제로 보지 않고 따로 알린다', () => {
  const calls = new Map([['point', new Map([['order', new Map([['holdPoints', 1]])]])]]);
  const { undeclared, idle } = compare(catalog, calls, new Map([['order', topics('order').slice(1)]]));
  assert.deepEqual(undeclared, []);
  assert.ok(idle.some((i) => i.who === 'order' && i.what === 'releasePointHold of point'));
  assert.ok(idle.some((i) => i.what === `subscription to ${topics('order')[0]}`));
  assert.ok(!idle.some((i) => i.what === 'holdPoints of point'));
});
test('호출자를 밝히지 않은 호출이 있으면 쓰지 않는다고 단정하지 않는다', () => {
  const { idle, anonymous } = compare(catalog, new Map([['wms', new Map([['', new Map([['getTask', 2]])]])]]), new Map());
  assert.ok(!idle.some((i) => i.what === 'getTask of wms'));
  assert.equal(anonymous.length, 1);
});
test('게이트웨이 주소를 함께 적은 스펙도 서비스가 받은 경로로 API를 찾는다', () => {
  const find = operationsOf(catalog.docs.get('storefront-bff-openapi'));
  assert.equal(find('GET', '/api/v1/orders/ord_1/tracking'), 'getTracking');
  assert.equal(find('GET', '/storefront/api/v1/my-page'), 'getMyPage');
  assert.equal(find('GET', '/other/api/v1/my-page'), undefined);
});
test('서버 주소의 변수는 기본값으로 바꿔 읽는다', () => {
  const server = { url: 'https://{env}.example.com/{base}', variables: { env: { default: 'prod' }, base: { default: 'api/v1' } } };
  assert.equal(serverUrl(server), 'https://prod.example.com/api/v1');
  assert.equal(operationsOf({ servers: [server], paths: { '/orders/{id}': { get: { operationId: 'getOrder' } } } })('GET', '/api/v1/orders/1'), 'getOrder');
  assert.equal(serverUrl(undefined), undefined);
});
